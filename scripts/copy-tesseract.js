// Copies the files Tesseract needs to read pictures in the browser into public/tesseract, so they are served from our
// own site (nothing is fetched from a CDN). Runs before `npm run dev` and `npm run build`; the folder is not committed.
import fs from 'node:fs'
import path from 'node:path'

const out = path.resolve('public/tesseract')
fs.mkdirSync(out, { recursive: true })
const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  // The LSTM engine only (createWorker('eng', 1)); the SIMD build is used where the browser supports it
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  // English, the compact "best_int" model (about 3 MB)
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
]
for (const [from, to] of files) fs.copyFileSync(path.resolve(from), path.join(out, to))
console.log(`tesseract: ${files.length} files in public/tesseract`)
