// Sticker notes and the rules that read them (lib/finance/stickers.js, receiptText.js, intake.js classify). The sticker
// texts are shaped like real Tesseract output of the studio's straightened stickers, with made-up names and amounts;
// the picture test draws its own sticker. No database. Run: npm run test:finance
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseReceiptText, stickerNotes } from '../../lib/finance/receiptText.js'
import { findStickers } from '../../lib/finance/stickers.js'
import { classify, weekFromNote, daysWorkedIn, daysOffIn } from '../../lib/finance/intake.js'

const ACC = { consumables: 50, cogs_materials: 46, cogs_outsourced: 48, cogs_labour: 47, travel: 71, repairs: 56, utilities: 55, courier_charges: 62 }
const CTX = {
  accounts: ACC,
  staff: [
    { id: 1, name: 'Bilal Tailor', aliases: ['Bilal Akhtar'], roleTitle: 'main tailor', payType: 'weekly_salary' },
    { id: 2, name: 'Kamran', aliases: ['Kamran Javed'], roleTitle: 'embroidery', payType: 'weekly_salary' },
    { id: 3, name: 'Master Rafiq', aliases: ['Rafiq Ahmed'], roleTitle: 'cutting master', payType: 'weekly_salary' },
    { id: 4, name: 'Master Tariq', aliases: ['Tariq Ahmed'], roleTitle: 'cutting master', payType: 'weekly_salary' },
    { id: 5, name: 'Saleem', aliases: [], roleTitle: 'tailor', payType: 'per_piece_external' },
  ],
  suppliers: [],
  labels: [
    { label: 'Salary', kind: 'salary' }, { label: 'Total', kind: 'ignore' }, { label: 'Water', kind: 'claim', accountId: 55 },
    { label: 'Lace', kind: 'expense', accountId: 46 }, { label: 'Funds added', kind: 'owner_funding' }, { label: 'Rent', kind: 'expense', accountId: 54 },
  ],
}
const transfer = (o) => ({ docType: 'bank_transfer', confidence: 0.9, fromName: 'KOKO ATELIER', ...o })

test('sticker lines: amounts with and without "/-", a dangling dash, carried-over lines and a list under its heading', () => {
  const n = stickerNotes([
    'Sep 31\nWeek 2\nEmbroider Salary - 15000/-\nTailor Salary - 13000 [11 Hours Overtime 2750] -\n15750/-',
    'Weekly Studio Expense\nWater 400\nMarker 100\nPink Lace 5 YD - 550\nTotal - 1050/-',
    'Ayesha 2 custom order\nstitching\n9000/-',
    'SO-00301 Blue Kurta\nOrder Payment 4000/-',
    'Master Salary - 12500 /- [5\nDays]',
  ])
  const by = (t) => n.find((l) => l.text.startsWith(t))
  assert.equal(by('Embroider Salary').amount, 15000)
  assert.equal(by('Tailor Salary').amount, 15750)
  assert.equal(by('Marker').amount, 100, '"Marker" is not March')
  assert.equal(by('Water').section, 'Weekly Studio Expense')
  assert.equal(by('Weekly Studio Expense').heading, true)
  assert.deepEqual(by('Ayesha'), { text: 'Ayesha 2 custom order stitching', amount: 9000 })
  assert.equal(by('SO-00301').amount, 4000, 'a line without an amount joins the single line under it')
  assert.equal(by('Master Salary').text, 'Master Salary - 12500 /- [5 Days]')
  assert.equal(by('Sep 31').amount, null)
})

test('Askari: each name sits above its label; the amount has no PKR', () => {
  const e = parseReceiptText(`askariba ink
FUNDS TRANSFERRED
Transaction reference ID # 900011223344
06-Aug-2031 08:09:51 PM
OMER FAROOQ
PAID FROM
hl x C263
TRANSFER TY 5 Interbank
ZAIN ALI STUDIO
TT EE J Meezan Bank
PURPOSE Other
AMOUNT 45,000`, { stickers: ['C9 Shoot Upfront Zain\n45000/-'] })
  assert.equal(e.amount, 45000); assert.equal(e.reference, '900011223344'); assert.equal(e.date, '2031-08-06')
  assert.equal(e.from_name, 'OMER FAROOQ'); assert.equal(e.to_name, 'ZAIN ALI STUDIO')
  assert.deepEqual(e.note_lines, [{ text: 'C9 Shoot Upfront Zain', amount: 45000 }])
})

test('a week belongs to the month with most of its days; "[5 Days]" is days worked', () => {
  // August 2026 starts on a Saturday: week 1 is the week ending the 8th
  assert.equal(weekFromNote('Aug 26 Week 1', '2026-08-09'), '2026-08-08')
  assert.equal(weekFromNote('Aug 26 Week 3', '2026-08-23'), '2026-08-22')
  assert.equal(weekFromNote('Jul 26 Wk 1', '2026-07-04'), '2026-07-04')
  assert.equal(daysWorkedIn('Master Salary - 12500 [5 Days]'), 5)
  assert.equal(daysWorkedIn('Salary 1 day off'), null)
  assert.equal(daysOffIn('Tailor Salary 11500 (1 day leave / 2 hr overtime)'), 1)
})

test("another person's salary on the transfer is theirs; overtime is split off; the list's total repairs one misread figure", () => {
  const notes = stickerNotes([
    'Sep 31\nWeek 2\nEmbroider Salary - 15000/-\nTailor Salary - 13000 [11 Hours Overtime 2750] -\n15750/-',
    'Weekly Studio Expense\nWater 400\nMarker 100\nPink Lace 5 YD - 5650\nTotal - 1050/-',
  ])
  const c = classify(transfer({ toName: 'BILAL AKHTAR', amount: 31800, date: '2031-09-14', noteLines: notes }), CTX)
  assert.equal(c.kind, 'staff_payment'); assert.equal(c.proposal.staffId, 1)
  const [emb, tailor, claim] = c.proposal.parts
  assert.deepEqual([emb.kind, emb.amount, emb.staffId], ['salary', '15000.00', 2])
  assert.deepEqual([tailor.kind, tailor.amount, tailor.staffId], ['salary', '13000.00', undefined])
  assert.equal(claim.kind, 'claim')
  const line = (t) => claim.lines.find((l) => l.description.startsWith(t))
  assert.deepEqual([line('Overtime').accountId, line('Overtime').amount], [47, '2750.00'])
  assert.equal(line('Water').accountId, 55)
  assert.equal(line('Marker').accountId, 50)
  assert.deepEqual([line('Pink Lace').accountId, line('Pink Lace').amount], [46, '550.00'])
  assert.equal(claim.amount, '3800.00')
  assert.match(c.issues.join(' '), /read as 5650: taken as 550/)
  assert.match(c.issues.join(' '), /another person's salary/)
})

test("only someone else's salary: it becomes that person's payment; \"Master\" picks the master who was paid", () => {
  const c = classify(transfer({ toName: 'BILAL AKHTAR', amount: 15000, date: '2031-09-21', noteLines: stickerNotes(['Sep 31\nWeek 3\nEmbroider Salary - 15000/-']) }), CTX)
  assert.equal(c.proposal.staffId, 2); assert.equal(c.proposal.parts[0].staffId, undefined)
  assert.match(c.issues.join(' '), /Paid into Bilal Tailor's account for Kamran/)
  const m = classify(transfer({ toName: 'TARIQ AHMED', amount: 15000, date: '2031-09-21', noteLines: stickerNotes(['Sep 31\nWeek 3\nMaster Salary - 15000/-']) }), CTX)
  assert.equal(m.proposal.staffId, 4); assert.equal(m.proposal.parts[0].staffId, undefined)
})

test('money in: an order payment and custom stitching on one transfer are split; a funds note with another amount is flagged', () => {
  const c = classify(transfer({ fromName: 'Omer Farooq', toName: 'KOKO ATELIER', amount: 13000, date: '2031-09-01',
    noteLines: stickerNotes(['Ayesha 2 custom order\nstitching\n9000/-', 'SO-00301 Blue Kurta\nOrder Payment 4000/-']) }), CTX)
  assert.equal(c.kind, 'customer_receipt'); assert.equal(c.proposal.orderNumber, 'SO-000301')
  assert.equal(c.proposal.customAmount, '9000.00'); assert.equal(c.proposal.amount, '13000.00'); assert.equal(c.proposal.via, 'omer')
  const f = classify(transfer({ fromName: 'OMER FAROOQ', toName: 'KOKO ATELIER', amount: 30000, date: '2031-09-01', noteLines: stickerNotes(['Funds added\n3000/-\nOmerf']) }), CTX)
  assert.equal(f.kind, 'owner_funding'); assert.match(f.issues.join(' '), /note says 3,000 but the slip shows 30,000/)
})

test('paid back to a director: no supplier made of him; the category comes from the note', () => {
  const c = classify(transfer({ toName: 'USMAN AHMED (ASAAN AC)', amount: 2000, date: '2031-09-01', noteLines: stickerNotes(['C9 Dupatta Lace\n2000/-']) }), CTX)
  assert.equal(c.kind, 'expense'); assert.equal(c.proposal.supplierName, ''); assert.equal(c.proposal.accountId, 46)
  assert.match(c.proposal.description, /^Paid to Usman: C9 Dupatta Lace/)
})

test('a sticker on a picture is found, straightened and painted out', () => {
  // A white page with an olive block, tilted writing in yellow on it
  const W = 400, H = 300, data = new Uint8ClampedArray(W * H * 4).fill(255)
  const put = (x, y, [r, g, b]) => { const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b }
  const tilt = 0.12
  for (let y = 0; y < 80; y++) for (let x = 0; x < 260; x++) {
    const px = 70 + x, py = Math.round(110 + y + x * tilt)
    put(px, py, [100, 90, 30])
    // three rows of "letters": short yellow bars
    if ([20, 40, 60].some((r) => y >= r - 4 && y <= r + 4) && x % 14 < 9 && x > 10 && x < 250) put(px, py, [240, 230, 60])
  }
  const { stickers, cleaned } = findStickers({ width: W, height: H, data })
  assert.equal(stickers.length, 1)
  assert.ok(Math.abs(stickers[0].angle - (Math.atan(tilt) * 180) / Math.PI) < 2, `angle ${stickers[0].angle}`)
  const i = (150 * W + 200) * 4
  assert.ok(cleaned.data[i] > 200 && cleaned.data[i + 2] > 200, 'the block is painted out with the page colour')
})
