// Reads an Inbox picture on this device: Tesseract (in the browser, from our own /tesseract files) turns the image into
// text, receiptText.js turns the text into fields, and the Inbox classifies them as it does any reading.
// Nothing is sent to an outside service. The engine loads once, the first time it is needed.
import { parseReceiptText } from '../../../lib/finance/receiptText.js'
import { getFinanceFile, getIntakeItem, saveIntakeItem } from '../../data/finance'

let engine
const getEngine = () => (engine ??= import('tesseract.js').then(({ createWorker }) =>
  createWorker('eng', 1, { workerPath: '/tesseract/worker.min.js', corePath: '/tesseract', langPath: '/tesseract', gzip: true, workerBlobURL: false }))
  .catch((err) => { engine = null; throw err }))

export async function readPicture({ mime, data }) {
  if (!/^image\//.test(mime || '')) throw new Error('Only photos and screenshots can be read on this device; type the details in for a PDF')
  const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))
  const worker = await getEngine()
  const { data: r } = await worker.recognize(new Blob([bytes], { type: mime }))
  return parseReceiptText(r.text, { ocrConfidence: (r.confidence || 0) / 100 })
}

// One Inbox item: read its picture here and save what was found (the server classifies and proposes the posting)
export async function readItemOnDevice(item) {
  const fileId = item.fileId ?? (await getIntakeItem(item.id)).fileId
  const extracted = await readPicture(await getFinanceFile(fileId))
  return saveIntakeItem(item.id, { extracted, readBy: 'device' })
}
