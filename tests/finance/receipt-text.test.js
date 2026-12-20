// Reading bank / wallet screenshots on the device (lib/finance/receiptText.js). The texts below are shaped like real
// Tesseract output of the apps the studio sees (garbled account masks, logo noise, sticker fragments) with made-up
// names, references and amounts. No database. Run: npm run test:finance
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseReceiptText } from '../../lib/finance/receiptText.js'

const ALFA_OUT = `EE ——
Transaction successful!
Ref # 012345678901
02-Jan-2031 01:35:59 AM
PKR 2,500
From KOKO ATELIER
REREAD BA
To BILAL AKHTAR
sok 523
Purpose of transfer Others
Transaction type InterBank
i (oul Best Bank F
ofr © ¢ 2022-2024 55x.
Wee e
ary RAVE"
2500/-`

const ALFA_RAAST = `Transaction successful!
Ref # FT3103406XY12Z3Q
03-Feb-2031 07:43:48 PM
PKR 7,400
From KOKO ATELIER
JE
To SARA NADEEM (ASAAN AC)
kkk kK 5 030
Purpose of transfer Others
Transaction type RAAST`

const MEEZAN_IN = `Transaction Successful
PKR 14,625
Jan 16,2031 | 12:36 AM
Reference Number: 604003
SN From Account:
(dh) HINA QADIR
SANE 1099xxx1163
To Account:
A KOKO ATELIER
PK00xxx2846 N`

const MEEZAN_NO_T = `Transaction Successful
PKR 11,000
Jan 28, 2031 | 9:21 PM
Reference Number: 207129
From Account:
AMIR RAZA
BY 0201x5932
0 Account:
KOKO ATELIER
0011xxx2846`

const SADAPAY = `2) SADAPAY
Rs. 3,000
Zara Khalid to
KOKO ATELIER
=
06 February 2031, 10:44 AM
Bank Alfalah (BAFL) *2846
= order 1149
shoeify 2% 5001-
Raast-912345 (AME
Remaining |S <`

test('Bank Alfalah (Alfa) payment out: amount, date and time, reference, names; mask and logo noise left out', () => {
  const r = parseReceiptText(ALFA_OUT, { ocrConfidence: 0.66 })
  assert.equal(r.source, 'Bank Alfalah')
  assert.equal(r.reference, '012345678901')
  assert.equal(r.date, '2031-01-02'); assert.equal(r.time, '01:35:59 AM')
  assert.equal(r.amount, 2500)
  assert.equal(r.from_name, 'KOKO ATELIER'); assert.equal(r.to_name, 'BILAL AKHTAR')
  assert.equal(r.to_account_last4, null, 'a garbled mask gives no digits rather than wrong ones')
  assert.equal(r.purpose, 'Others · InterBank')
  assert.ok(!r.note_lines.some((l) => /sok|RAVE|Best Bank/i.test(l.text)), 'noise is not a note')
  assert.ok(r.confidence > 0.6 && r.confidence <= 0.66)
})

test('a Raast reference with letters, and a name with a bracket', () => {
  const r = parseReceiptText(ALFA_RAAST)
  assert.equal(r.reference, 'FT3103406XY12Z3Q')
  assert.equal(r.to_name, 'SARA NADEEM (ASAAN AC)')
  assert.equal(r.purpose, 'Others · RAAST')
  assert.deepEqual(r.note_lines, [])
})

test('Meezan money in: "Mon D,YYYY | time", reference number, last 4 digits both sides, a stray fragment off the name', () => {
  const r = parseReceiptText(MEEZAN_IN, { ocrConfidence: 0.84 })
  assert.equal(r.source, 'Meezan Bank')
  assert.equal(r.date, '2031-01-16'); assert.equal(r.time, '12:36 AM')
  assert.equal(r.reference, '604003'); assert.equal(r.amount, 14625)
  assert.equal(r.from_name, 'HINA QADIR'); assert.equal(r.from_account_last4, '1163')
  assert.equal(r.to_name, 'KOKO ATELIER'); assert.equal(r.to_account_last4, '2846')
})

test('Meezan with the "T" of "To Account" dropped, and a one-x mask', () => {
  const r = parseReceiptText(MEEZAN_NO_T)
  assert.equal(r.from_name, 'AMIR RAZA'); assert.equal(r.from_account_last4, '5932')
  assert.equal(r.to_name, 'KOKO ATELIER'); assert.equal(r.to_account_last4, '2846')
})

test('SadaPay over Raast: the app (not the receiving bank), "Name to" / receiver, long date, Raast reference', () => {
  const r = parseReceiptText(SADAPAY)
  assert.equal(r.source, 'SadaPay')
  assert.equal(r.amount, 3000); assert.equal(r.date, '2031-02-06'); assert.equal(r.time, '10:44 AM')
  assert.equal(r.reference, 'Raast-912345')
  assert.equal(r.from_name, 'Zara Khalid'); assert.equal(r.to_name, 'KOKO ATELIER'); assert.equal(r.to_account_last4, '2846')
  assert.ok(r.note_lines.some((l) => /order 1149/.test(l.text) && l.amount == null), 'an order number is not an amount')
})

test('note lines that read cleanly are kept, an amount on its own joins the line before it', () => {
  const r = parseReceiptText(`Transaction successful!
Ref # 099999999999
05-Mar-2031 10:00:00 AM
PKR 23,200
From KOKO ATELIER
To BILAL AKHTAR
Mar 31 Week 2
Tailor Salary
17,500/-
Market 5700/-
total =23,200`)
  assert.deepEqual(r.note_lines, [
    { text: 'Mar 31 Week 2', amount: null },
    { text: 'Tailor Salary', amount: 17500 },
    { text: 'Market 5700/-', amount: 5700 },
    { text: 'total =23,200', amount: 23200 },
  ])
})

test('nothing readable: no fields, no confidence', () => {
  const r = parseReceiptText('~~ ## ..\n\n')
  assert.equal(r.amount, null); assert.equal(r.date, null); assert.equal(r.reference, null); assert.equal(r.confidence, 0)
})
