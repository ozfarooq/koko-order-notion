// Reads an Inbox picture on this device: Tesseract (in the browser, from our own /tesseract files) turns the image into
// text, receiptText.js turns the text into fields, and the Inbox classifies them as it does any reading.
// The coloured sticker notes are found first (stickers.js), straightened and read one by one; the receipt itself is read
// with them painted out. Nothing is sent to an outside service. The engine loads once, the first time it is needed.
import { parseReceiptText } from '../../../lib/finance/receiptText.js'
import { findStickers } from '../../../lib/finance/stickers.js'
import { getFinanceFile, getIntakeItem, saveIntakeItem } from '../../data/finance'

let engine
const getEngine = () => (engine ??= import('tesseract.js').then(({ createWorker }) =>
  createWorker('eng', 1, { workerPath: '/tesseract/worker.min.js', corePath: '/tesseract', langPath: '/tesseract', gzip: true, workerBlobURL: false }))
  .catch((err) => { engine = null; throw err }))

const MAX_SIDE = 2400   // a phone photo is scaled down to this first: plenty for the text, and quick to scan for stickers
const canvasOf = (w, h) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }))
const pngOf = (c) => (c.convertToBlob ? c.convertToBlob({ type: 'image/png' }) : new Promise((ok) => c.toBlob(ok, 'image/png')))
async function pixelsToPng({ width, height, data }) {
  const c = canvasOf(width, height)
  c.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
  return pngOf(c)
}

export async function readPicture({ mime, data }) {
  if (!/^image\//.test(mime || '')) throw new Error('Only photos and screenshots can be read on this device; type the details in for a PDF')
  const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))
  const worker = await getEngine()
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }))
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale)
  const c = canvasOf(w, h), ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  const { stickers, cleaned } = findStickers(ctx.getImageData(0, 0, w, h))

  // Each sticker on its own, as one block of text; a sticker that doesn't read cleanly (a photo's background) is dropped
  const notes = []
  await worker.setParameters({ tessedit_pageseg_mode: '6' })
  for (const s of stickers) {
    const { data: r } = await worker.recognize(await pixelsToPng(s.image))
    if (r.confidence >= 55 && /[A-Za-z]{3,}/.test(r.text)) notes.push(r.text)
  }
  // The receipt, with the stickers painted out (as one block: the label and its value stay on one line)
  await worker.setParameters({ tessedit_pageseg_mode: '6' })
  const { data: r } = await worker.recognize(await pixelsToPng(cleaned))
  return parseReceiptText(r.text, { ocrConfidence: (r.confidence || 0) / 100, stickers: notes })
}

// One Inbox item: read its picture here and save what was found (the server classifies and proposes the posting)
export async function readItemOnDevice(item) {
  const fileId = item.fileId ?? (await getIntakeItem(item.id)).fileId
  const extracted = await readPicture(await getFinanceFile(fileId))
  return saveIntakeItem(item.id, { extracted, readBy: 'device' })
}
