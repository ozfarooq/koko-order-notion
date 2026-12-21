// Turns the text read from a bank / wallet transfer screenshot on the user's own device (Tesseract, in the browser)
// into the same fields the Inbox gets from any reader: amount, date, time, reference, who sent it, who got it, the
// bank or app, and any note lines. No outside service is involved. Pure function: shared by the browser and the tests.
//
// Layouts it knows (anything else still gets the amount, date and reference by pattern):
//   Bank Alfalah (Alfa app)   "Ref # 019676607435" · "02-Jan-2026 01:35:59 AM" · "PKR 2,500" · "From KOKO ATELIER" · "To ABDUR REHMAN"
//   Meezan                    "PKR 14,625" · "Jan 16, 2026 | 12:36 AM" · "Reference Number: 684003" · "From Account:" / name / 1025xxx1163
//   SadaPay / Raast           "Rs. 3,000" · "Hania Azhar to" / "KOKO ATELIER" · "06 February 2026, 10:44 AM" · "Raast-962738"
//   Askari                    "Transaction reference ID # 218611364523" · "PAID FROM" / "OMER FAROOQ" · "BENEFICIARY" / "KOKO ATELIER" · "AMOUNT 150,000"
//   Raast receipt             "Transaction ID # 340206123" · "From Omer Farooq" · "Receiver Name KOKO ATELIER" · "PKR 17,000"
// The coloured sticker notes are read on their own (stickers.js finds them, straightens them and reads each one) and come
// in as `stickers`; without them, only note lines in the picture's own text that look like real words are kept.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*'
const pad = (n) => String(n).padStart(2, '0')
const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2020 && y <= 2199 ? `${y}-${pad(m)}-${pad(d)}` : null)
const num = (s) => { const v = Number(String(s).replace(/,/g, '')); return Number.isFinite(v) && v > 0 ? v : null }

// Apps before banks: a SadaPay receipt names the receiving bank too
const SOURCES = [
  [/sada\s*pay/i, 'SadaPay'], [/jazz\s*cash/i, 'JazzCash'], [/easy\s*paisa/i, 'Easypaisa'], [/\bnaya\s*pay/i, 'NayaPay'],
  [/\balfa\b|bank\s*alfalah|\bbafl\b/i, 'Bank Alfalah'], [/meezan/i, 'Meezan Bank'], [/\bhbl\b|habib bank/i, 'HBL'], [/\bubl\b|united bank/i, 'UBL'], [/\bmcb\b/i, 'MCB'],
  [/askari/i, 'Askari Bank'], [/allied|\babl\b/i, 'Allied Bank'], [/faysal/i, 'Faysal Bank'], [/standard chartered/i, 'Standard Chartered'],
]
// Words in capitals that are labels, not names
const CAPS_SKIP = /^(?:TRANSACTION|SUCCESSFUL|FUNDS|TRANSFERRED|TRANSFER|PAID|FROM|TO|BENEFICIARY|PURPOSE|AMOUNT|TYPE|PKR|RS|INTERBANK|RAAST|OTHERS?|RECEIPT|BANK|LIMITED|IBAN|ACCOUNT|REFERENCE|DATE|TIME)$/
// App furniture that is never part of a note
const FURNITURE = /transaction\s+successful|best\s*bank|digital\s+excellence|banking\s+awards|powered\s+by|date\s*&\s*time|receiver'?s\s+account|purpose\s+of\s+transfer|transaction\s+type|^\W*(sada\s*pay|meezan|raast|alfa|odfox)\b|20\d\d\s*-\s*20\d\d|\(BAFL\)|[x*]{2,}\d|\*\s*\d{4}\b/i

// A person or company name as printed: letters, spaces, dots and brackets; drops OCR junk at either end
function cleanName(s) {
  const t = String(s || '').replace(/[^A-Za-z .()&'-]/g, ' ').replace(/\s+/g, ' ').trim()
  const words = t.split(' ').filter((w) => /[A-Za-z]{2,}/.test(w) || /^\(?[A-Z]{2,}\)?$/.test(w))
  // A short bracketed or lower-case fragment in front of a capitalised name is OCR noise ("(dh) SIDRA KASHIF")
  while (words.length > 1 && (/^\(.{0,3}\)$/.test(words[0]) || (/[a-z]/.test(words[0]) && words[0].length <= 3 && words.slice(1).join('') === words.slice(1).join('').toUpperCase()))) words.shift()
  const name = words.join(' ').replace(/^[^A-Za-z(]+|[^A-Za-z)]+$/g, '')
  return name.length >= 3 ? name : null
}
// The last 4 digits of a masked account ("1025xxx1163", "PK83xxx2846", "*2846"); null when the digits didn't read cleanly
function last4Of(s) {
  const m = String(s || '').match(/(?:[x*•]{2,}|\*|(?<=\d{2})[x*])\s*(\d{4})\b/i)
  return m ? m[1] : null
}
// A note line's amount, only where the note marks it: "2500/-", "= 43,500", "Rs 5,700" (a bare number may be an order number)
function noteAmount(s) {
  const m = s.match(/([\d][\d,]*)\s*\/-/) || s.match(/=\s*([\d][\d,]*)\s*$/) || s.match(/\b(?:Rs\.?|PKR)\s*([\d][\d,]*)/i)
  return m ? num(m[1]) : null
}
// A note worth keeping names what the money was for; sticker noise and garbled account digits don't
const KEYWORDS = /\b(salary|advance|week|order|fabric|maintenance|rent|bill|total|paid|payment|market|stitching|lining|shoot|fusing|cod|remaining|received|recieved|deducted|adjustments?|pending|leave|day off|tailor|master|karigar|embroidery|dyeing|electric|internet|utility|fuel|transport|courier|refund|loan|director|owner|SO-\d+|C\d{1,2})\b/i
const wordy = (s) => KEYWORDS.test(s)

export function parseReceiptText(text, { ocrConfidence = 1, stickers = [] } = {}) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const all = lines.join('\n')
  const used = new Set()
  const take = (i) => used.add(i)
  const out = { doc_type: 'bank_transfer', source: null, reference: null, date: null, time: null, amount: null, fee: null, currency: 'PKR',
    from_name: null, from_account_last4: null, to_name: null, to_account_last4: null, purpose: null, note_lines: [], confidence: 0 }

  // Bank or app
  // The layout tells the bank when the logo didn't read
  out.source = SOURCES.find(([re]) => re.test(all))?.[1]
    || (/ref\s*#/i.test(all) && /transaction\s+type/i.test(all) ? 'Bank Alfalah'
      : /reference\s+number\s*:/i.test(all) && /from\s+account\s*:/i.test(all) ? 'Meezan Bank' : null)

  // Amount: the first "PKR 2,500" / "Rs. 3,000"
  for (const [i, l] of lines.entries()) {
    const m = l.match(/\b(?:PKR|Rs\.?)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i)
    if (m && num(m[1])) { out.amount = num(m[1]); take(i); break }
  }
  // ...or "AMOUNT 150,000" (Askari)
  if (!out.amount) {
    for (const [i, l] of lines.entries()) {
      const m = l.match(/^\W*(?:transfer\s+)?amount\b\W*([0-9][0-9,]*(?:\.\d{1,2})?)\s*$/i)
      if (m && num(m[1])) { out.amount = num(m[1]); take(i); break }
    }
  }
  // Fee shown separately
  const fee = all.match(/\bfee\b[^\d\n]{0,12}([0-9][0-9,]*(?:\.\d{1,2})?)/i)
  if (fee) out.fee = num(fee[1])

  // Reference: "Ref # …", "Reference Number: …", "Raast-962738", "TID …", "RRN …"
  for (const [i, l] of lines.entries()) {
    const m = l.match(/\b(?:ref(?:erence)?(?:\s*(?:#|no\.?|number|numb\w*|id))?|tid|rrn|transaction\s+id)\s*[:#.]?\s*([A-Z0-9][A-Z0-9-]{4,})/i)
    if (m && /\d/.test(m[1])) { out.reference = m[1]; take(i); break }
  }
  if (!out.reference) { const r = all.match(/\bRaast-?\s?(\d{5,})\b/i); if (r) out.reference = `Raast-${r[1]}` }

  // Date and time: "02-Jan-2026 01:35:59 AM", "Jan 16, 2026 | 12:36 AM", "06 February 2026, 10:44 AM", "16/01/2026"
  for (const [i, l] of lines.entries()) {
    let d = null, m
    if ((m = l.match(new RegExp(`\\b(\\d{1,2})[-\\s/.]${MON}[-\\s/.,]+(\\d{4})\\b`, 'i')))) d = iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1])
    else if ((m = l.match(new RegExp(`\\b${MON}\\s+(\\d{1,2}),?\\s*(\\d{4})\\b`, 'i')))) d = iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2])
    else if ((m = l.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/))) d = iso(+m[3], +m[2], +m[1])
    if (d) {
      out.date = d
      const t = l.match(/\b(\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M)\b/i)
      if (t) out.time = t[1].toUpperCase().replace(/\s+/, ' ')
      take(i); break
    }
  }

  // Who sent it and who got it
  const party = (re) => {
    for (const [i, l] of lines.entries()) {
      const m = l.match(re)
      if (!m) continue
      take(i)
      let name = cleanName(m[1]), at = i
      if (!name && lines[i + 1]) { name = cleanName(lines[i + 1]); at = i + 1; take(at) }
      // The masked account is on the next line or two
      let last4 = null
      for (const j of [at + 1, at + 2]) if (lines[j] && (last4 = last4Of(lines[j]))) { take(j); break }
      if (!last4 && lines[at + 1] && !/[a-z]{3,}/i.test(lines[at + 1].replace(/x{2,}/gi, ''))) take(at + 1)   // garbled mask
      return { name, last4 }
    }
    return null
  }
  const from = party(/(?:^|\s)(?:Paid\s+From|Sender'?s?\s+Name|From)(?:\s+Account)?\s*:?\s*(.*)$/i)
  // "To" must be a word on its own ("Total" is a note); OCR sometimes drops the T ("0 Account:")
  const to = party(/(?:^|\s)(?:Beneficiary|Receiver'?s?\s+Name|Paid\s+To|To|0)\b(?:\s+Account)?\s*:?\s*(.*)$/i)
  if (from) { out.from_name = from.name; out.from_account_last4 = from.last4 }
  if (to) { out.to_name = to.name; out.to_account_last4 = to.last4 }
  // SadaPay style: "Hania Azhar to" / "KOKO ATELIER", or both on one line
  if (!out.from_name || !out.to_name) {
    for (const [i, l] of lines.entries()) {
      const m = l.match(/^(.+?)\s+to(?:\s+(.+))?$/i)
      if (!m || /account|transfer|type/i.test(l)) continue
      const a = cleanName(m[1]), b = cleanName(m[2] || lines[i + 1])
      if (a && b) { out.from_name ||= a; out.to_name ||= b; take(i); if (!m[2]) take(i + 1); break }
    }
  }
  // Askari prints each name above its label ("OMER FAROOQ" / "PAID FROM"), and a photo of a phone may lose the labels:
  // then the names in capitals, in order, are the sender and the receiver
  const askari = /paid\s+from/i.test(all) && /funds\s+transferred|beneficiary/i.test(all)
  if (askari || !out.from_name || !out.to_name) {
    const names = []
    for (const l of lines) {
      for (const m of l.matchAll(/\b[A-Z][A-Z.]{2,}(?:\s+\(?[A-Z][A-Z.)]{1,}){1,3}/g)) {
        const words = m[0].split(/\s+/).filter((w) => !CAPS_SKIP.test(w.replace(/[().]/g, '')))
        if (words.filter((w) => /[A-Z]{3,}/.test(w)).length >= 2) names.push(words.join(' '))
      }
    }
    const list = [...new Set(names)]
    if (list.length >= 2) { out.from_name = list[0]; out.to_name = list[1]; out.from_account_last4 = askari ? null : out.from_account_last4 }
  }
  // "Receiver's Account" / "Bank Alfalah (BAFL) *2846"
  if (!out.to_account_last4) { const r = all.match(/receiver'?s\s+account[\s\S]{0,60}?\*\s*(\d{4})\b/i) || all.match(/\(BAFL\)\s*\*\s*(\d{4})/i); if (r) out.to_account_last4 = r[1] }

  // Purpose and transfer type
  const p = all.match(/purpose\s+of\s+transfer\s*:?\s*(.+)/i), ty = all.match(/transaction\s+type\s*:?\s*(.+)/i)
  out.purpose = [p?.[1], ty?.[1]].filter(Boolean).map((s) => s.trim()).join(' · ') || null

  // Note lines: what is left that reads as words; an amount on its own joins the line before it
  const notes = []
  for (const [i, l] of lines.entries()) {
    if (used.has(i) || FURNITURE.test(l)) continue
    const amount = noteAmount(l)
    const onlyAmount = amount != null && !/[A-Za-z]{2,}/.test(l)
    if (onlyAmount && notes.length && notes.at(-1).amount == null) { notes.at(-1).amount = amount; continue }
    if (!wordy(l) && !onlyAmount) continue
    notes.push({ text: l, amount })
  }
  const fromStickers = stickerNotes(stickers)
  out.note_lines = fromStickers.length ? fromStickers.slice(0, 40) : notes.slice(0, 12)

  // How sure: the three fields that matter, scaled by how cleanly the text read
  const found = (out.amount ? 0.45 : 0) + (out.date ? 0.3 : 0) + (out.reference ? 0.25 : 0)
  out.confidence = Math.round(found * Math.max(0, Math.min(1, ocrConfidence)) * 100) / 100
  return out
}

// ── Sticker notes ──────────────────────────────────────────────────────
// Each sticker's text, line by line, into note lines { text, amount, section }:
//   "Aug 26" / "Week 1" / "Tailor Salary - 13000 [11 Hours Overtime 2750] -" / "15750/-" -> the week, then the salary at 15,750
//   "Weekly Studio Expense" / "Water 400" / "Button - 150" / "Total - 6040/-"            -> lines under that heading (section)
//   "Fatima Hussain 3 custom order" / "stitching" / "10000/-"                           -> one line at 10,000
// whole month names only ("Marker 100" is not March)
const MONTH_WORD = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const PERIODISH = new RegExp(`^(?:week\\s*\\d|wk\\s*\\d|${MONTH_WORD}\\.?\\s*'?\\d{2,4})\\b`, 'i')
const MONTH_BEFORE = new RegExp(`\\b${MONTH_WORD}\\.?\\s*'?$`, 'i')
// The amount a sticker line gives: "2000/-", "Water 400", "Button - 150", "Tailor Salary - 11500 (1 day"; a line ending
// in a dash has its amount on the next line
export function stickerAmount(l) {
  if (/-\s*$/.test(l) && !/\/\s*-\s*$/.test(l)) return { amount: null, more: true }
  let m = [...l.matchAll(/(\d[\d,]*)\s*\/\s*-/g)].at(-1)
  if (!m) m = l.match(/(?:^|[\s-])(\d[\d,]{2,})\s*$/)
  if (!m) m = l.match(/\s-\s*(\d[\d,]{2,})\b/)
  if (!m || MONTH_BEFORE.test(l.slice(0, m.index + m[0].indexOf(m[1])))) return { amount: null }
  const v = num(m[1])
  return { amount: v != null && v >= 50 ? v : null }
}
const unclosed = (t) => (t.match(/[([]/g) || []).length > (t.match(/[)\]]/g) || []).length
export function stickerNotes(texts = []) {
  const out = []
  for (const text of texts) {
    const items = []
    for (const raw of String(text || '').split(/\r?\n/)) {
      const l = raw.replace(/[|~=_—«»•“”]+/g, ' ').replace(/^[^A-Za-z0-9([]+/, '').replace(/\s+/g, ' ').trim()
      if (!/[A-Za-z]{2,}|\d{2,}/.test(l)) continue
      const { amount, more } = stickerAmount(l)
      const onlyAmount = amount != null && !/[A-Za-z]{2,}/.test(l)
      const prev = items.at(-1)
      if (onlyAmount && prev && prev.amount == null && !prev.period) { prev.amount = amount; prev.more = false; continue }
      // A line carried over: after an open bracket or a dangling dash, or starting in lower case ("stitching", "delivery")
      if (prev && amount == null && !prev.period && (unclosed(prev.text) || prev.more || /^[a-z([]/.test(l))) { prev.text += ` ${l}`; continue }
      if (prev && prev.more && amount != null) { prev.text += ` ${l}`; prev.amount = amount; prev.more = false; continue }
      items.push({ text: l, amount, more: !!more, period: amount == null && PERIODISH.test(l) })
    }
    // A line with no amount over a single line with one belongs to it ("SO-000222 Tea Pink Rosa" / "Order Payment 7000/-")
    for (let i = items.length - 2; i >= 0; i--) {
      const x = items[i], y = items[i + 1]
      if (x.amount == null && !x.period && y.amount != null && !y.period && (i + 2 >= items.length || items[i + 2].amount == null)) { y.text = `${x.text} ${y.text}`; items.splice(i, 1) }
    }
    // A heading with no amount over two or more lines with amounts is their section ("Weekly Studio Expense")
    let section = null
    for (const [i, x] of items.entries()) {
      let heading = false
      if (x.amount == null && !x.period) {
        const under = []
        for (const y of items.slice(i + 1)) { if (y.amount == null) break; under.push(y) }
        section = under.length >= 2 ? x.text : null
        heading = !!section
      }
      out.push({ text: x.text, amount: x.amount, ...(heading ? { heading: true } : section && x.amount != null ? { section } : {}) })
    }
  }
  return out
}
