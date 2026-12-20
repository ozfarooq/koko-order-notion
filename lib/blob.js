// File storage on Vercel Blob (receipts, payment proofs, statements). Switched on when a Blob store is connected to the
// project: either a private store reached through Vercel OIDC (BLOB_STORE_ID; Vercel supplies the sign-in to each
// function, no secret is stored) or an older read-write token (BLOB_READ_WRITE_TOKEN). Without either (tests, local
// work) files stay in the database as before. A private store's files can't be opened even with their URL; either way
// files are always read back through the API, behind the login.
import { put, get, del } from '@vercel/blob'
import { HttpError } from './db.js'

export const blobOn = () => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN)
// The store connected through OIDC is private; a read-write token store from before is public
const access = () => (process.env.BLOB_STORE_ID ? 'private' : 'public')
const isPrivate = (url) => /\.private\.blob\.vercel-storage\.com\//.test(String(url || ''))

const safe = (s) => String(s || 'file').normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(0, 80)

// folder/yyyy-mm/name-<random>.ext -> the blob URL
export async function putBlob(folder, name, bytes, mime) {
  const month = new Date().toISOString().slice(0, 7)
  const r = await put(`${safe(folder)}/${month}/${safe(name)}`, bytes, { access: access(), contentType: mime, addRandomSuffix: true })
  return r.url
}

export async function readBlob(url) {
  if (isPrivate(url)) {
    const r = await get(url, { access: 'private', useCache: false })
    if (!r || r.statusCode !== 200 || !r.stream) throw new HttpError(502, "The stored file couldn't be read")
    return Buffer.from(await new Response(r.stream).arrayBuffer())
  }
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) throw new HttpError(502, `The stored file couldn't be read (${r.status})`)
  return Buffer.from(await r.arrayBuffer())
}

export async function deleteBlob(url) {
  if (url && blobOn()) await del(url).catch(() => {})
}
