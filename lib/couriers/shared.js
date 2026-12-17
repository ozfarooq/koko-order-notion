// Shared by every courier connector (lib/couriers/*.js): the delivery address the way couriers read it, the
// Pakistani mobile format, the airway-bill description and matching the order's city to a courier's cities.
// Pure functions, tested in tests/finance/trax-booking.test.js.

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '')
// The order's city to one of the courier's cities: exact name first, then a few spellings people use
const ALIASES = { isb: 'islamabad', lhr: 'lahore', khi: 'karachi', pindi: 'rawalpindi', rwp: 'rawalpindi', fsd: 'faisalabad', dha: 'lahore' }
export function matchCity(name, list) {
  const n = norm(name)
  if (!n) return null
  const byName = (x) => list.find((c) => norm(c.name) === x)
  return byName(n) || byName(ALIASES[n] || '') || null
}
// Pakistani mobile in the 03001234567 form couriers want; '' when it can't be one
export function normalPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '')
  if (d.startsWith('0092')) d = d.slice(2)
  if (d.startsWith('92') && d.length === 12) d = '0' + d.slice(2)
  if (d.length === 10 && d.startsWith('3')) d = '0' + d
  return /^03\d{9}$/.test(d) ? d : ''
}
export const todayPk = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
// As on the Excel bookings: "SO-000228 | Shopify #1188 | DUNE VELORA Size Medium Qty 1"
const SIZE_WORDS = { XS: 'X-Small', S: 'Small', M: 'Medium', L: 'Large', XL: 'X-Large', XXL: 'XX-Large' }
export function description(order) {
  const lines = (order.items || []).map((i) => {
    const size = String(i.size || '').trim()
    return `${i.product}${size ? ` Size ${SIZE_WORDS[size.toUpperCase()] || size}` : ''} Qty ${i.quantity || 1}`
  })
  const shopify = order.shopifyOrderNumber ? `Shopify #${String(order.shopifyOrderNumber).replace(/^#/, '')}` : null
  return [order.orderNumber, shopify, lines.join(', ') || 'Outfit'].filter(Boolean).join(' | ').slice(0, 190)
}

// The delivery address the way couriers read it: "house 12 street 3 f7/2 islamabad, House" in Islamabad
// becomes "House # 12, Street # 3, F-7/2, Islamabad". Words get a capital first letter, short codes
// (DHA, 26-LG) stay capitals, a repeated city or a stray "House" label from the website checkout is dropped,
// and the city goes once at the end.
const NUMBERED = [
  [/^(?:house|h)$/, 'House'], [/^(?:street|st|str|gali)$/, 'Street'], [/^(?:plot)$/, 'Plot'], [/^(?:flat|apt|apartment)$/, 'Flat'],
  [/^(?:shop)$/, 'Shop'], [/^(?:office)$/, 'Office'], [/^(?:lane)$/, 'Lane'], [/^(?:sector)$/, 'Sector'], [/^(?:block|blk)$/, 'Block'], [/^(?:phase|ph)$/, 'Phase'],
]
const UPPER = new Set(['dha', 'pwd', 'pcsir', 'wapda', 'pia', 'nfc', 'eme', 'pchs', 'gor', 'cbr', 'ichs', 'pechs', 'smchs', 'kda', 'lda', 'cda',
  'pgechs', 'phechs', 'nespak', 'ghq', 'hq', 'gt', 'uet', 'lums', 'fccu', 'ptcl', 'ntc', 'wwf', 'pmdc', 'pak'])
const SMALL = new Set(['and', 'of', 'the'])
const LABELS = /^(?:house|home|office|apartment|flat|work|other|pakistan)$/i
const PROVINCES = /^(?:punjab|sindh|kpk|kp|khyber|pakhtunkhwa|balochistan|baluchistan|ict|gilgit|baltistan|ajk|pakistan)$/i
const isNumberish = (w) => /^\d+[a-z]?(?:[-/][a-z0-9]+)*$|^[a-z]{1,2}-?\d+[a-z]?(?:[-/][a-z0-9]+)*$/i.test(w)
const sectorOf = (w) => { const m = /^([d-i])-?(\d{1,2})(?:\/(\d))?$/i.exec(w); return m ? `${m[1].toUpperCase()}-${m[2]}${m[3] ? `/${m[3]}` : ''}` : null }
// One word: "lahore" Lahore, "26-lg" 26-LG, "275-zeeshan" 275-Zeeshan, "15th" 15th, "dha" DHA
function word(w) {
  const lower = w.toLowerCase()
  if (UPPER.has(lower.replace(/[^a-z]/g, ''))) return w.toUpperCase()
  if (/^\d+(?:st|nd|rd|th)$/i.test(w)) return lower
  if (/\d/.test(w)) return w.split(/([-/])/).map((p) => (/\d/.test(p) || p.length <= 2 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1).toLowerCase())).join('')
  if (w.length <= 3 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w     // already a code: LG, GT
  return lower.replace(/(^|[-'(.])([a-zà-ɏ])/g, (m, a, b) => a + b.toUpperCase())
}
// Phone numbers, "Pakistan", postcodes and the province are left off the airway bill (the phone has its own field)
const PHONE = /(?:\b(?:contact|cell|mobile|mob|phone|ph|tel|whatsapp)\b\s*(?:no\.?|#)?\s*:?\s*)?(?:\+\s?92|\b0092|\b92|\b0)\s?-?3\d{2}\s?-?\d{3}\s?-?\d{4}\b/gi
function clean(part) {
  const words = part.replace(PHONE, ' ').replace(/(?<=\w)\+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  while (words.length && (PROVINCES.test(words[words.length - 1]) || /^\d{5}$/.test(words[words.length - 1]))) words.pop()
  return words
}
export function formatAddress(address, city = '') {
  const cityN = norm(city)
  const out = []
  for (let part of String(address || '').split(/[\n,;]+/)) {
    part = part.replace(/\s+/g, ' ').replace(/\.+$/, '').trim()
    if (!part || LABELS.test(part)) continue
    const words = clean(part)
    // A trailing city name ("Cantt Sialkot", "Lahore Punjab 54700") is dropped: the city is added once at the end
    while (cityN && words.length > 1 && norm(words[words.length - 1]) === cityN) { words.pop(); while (words.length && (PROVINCES.test(words[words.length - 1]) || /^\d{5}$/.test(words[words.length - 1]))) words.pop() }
    if (!words.length || (cityN && norm(words.join('')) === cityN)) continue
    const segs = []
    let cur = []
    const flush = () => { if (cur.length) segs.push(cur.join(' ')); cur = [] }
    for (let i = 0; i < words.length; i++) {
      const raw = words[i], w = raw.toLowerCase().replace(/[#:.]+$/, '')
      const label = NUMBERED.find(([re]) => re.test(w))?.[1]
      // "house no 10", "h# 10", "st. 5", "street #65"
      let j = i + 1
      while (j < words.length && /^(?:no[.:]?|#|number|num)$/i.test(words[j])) j++
      // "no.237", "no:12", "#45" glued to the number
      let next = words[j] && words[j].replace(/^(?:no[.:]|#)(?=\w)/i, ''), glued = null
      if (!label && /^(?:h|house|st|street)#\d/i.test(raw)) { glued = raw.split('#') }
      if (glued) { flush(); cur.push(`${NUMBERED.find(([re]) => re.test(glued[0].toLowerCase()))[1]} # ${glued[1].toUpperCase()}`); flush(); continue }
      if (label && next && (isNumberish(next.replace(/^#/, '')) || (['Block', 'Sector', 'Phase'].includes(label) && /^[a-z]{1,2}\d?$/i.test(next)))) {
        if (label !== 'Phase' && label !== 'Block') flush()
        const val = next.replace(/^#/, '')
        cur.push(['House', 'Street', 'Plot', 'Flat', 'Shop', 'Office', 'Lane'].includes(label) ? `${label} # ${val.toUpperCase()}` : `${label} ${sectorOf(val) || val.toUpperCase()}`)
        // "DHA Phase 6" stays together; house and street numbers are their own parts
        if (label !== 'Phase' && label !== 'Block') flush()
        i = j
        continue
      }
      const sector = sectorOf(w)
      if (sector) { flush(); segs.push(sector); continue }
      // "Quaid e Azam Road": Quaid-e-Azam Road
      if (/^e$/i.test(raw) && cur.length && words[i + 1] && !/^(?:Block|Sector|Phase) /.test(cur[cur.length - 1])) { cur[cur.length - 1] += `-e-${word(words[++i])}`; continue }
      cur.push(cur.length && SMALL.has(raw.toLowerCase()) ? raw.toLowerCase() : word(raw))
    }
    flush()
    for (const s of segs) if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  // "DHA" then "Phase 6" read as one: join a lone code with the phase/block after it
  const joined = []
  for (const s of out) {
    if (/^(?:Phase|Block) /.test(s) && joined.length && /^[A-Z]{2,5}$/.test(joined[joined.length - 1])) joined[joined.length - 1] += ` ${s}`
    else joined.push(s)
  }
  if (city) joined.push(word(String(city).trim()))
  return joined.join(', ').slice(0, 190)
}

// A courier's status text in the stages the studio works with, for every courier (Trax's own words, and the
// fallback for couriers without a connector)
export function stageOf(status) {
  const s = String(status || '').toLowerCase()
  if (!s) return 'Not tracked'
  if (/cancel/.test(s)) return 'Cancelled'
  if (/return|rto|refus/.test(s)) return 'Returned'
  if (/unsuccess|failed|attempt|hold|not deliver|not\s*avail|not\s*respond|reschedul/.test(s)) return 'Delivery problem'
  if (/delivered/.test(s)) return 'Delivered'
  if (/booked/.test(s)) return 'Awaiting pickup'
  return 'In transit'
}
