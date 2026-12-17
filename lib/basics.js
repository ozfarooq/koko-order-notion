// The smallest shared pieces of the API, with no database: an error carrying its HTTP status, and a text field
// that is empty when blank. lib/db.js offers them too; modules that db.js itself imports (inventory) take them
// from here, so the two never import each other.
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export const blank = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim())
