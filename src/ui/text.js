// Headings in Title Case: "Workload ahead" → "Workload Ahead", "Sales by design" → "Sales by Design".
// Small joining words stay lower case (unless first or last); words with capitals already (PKR, SO-000244,
// WhatsApp, ONDINE) are left as they are. Questions and sentences (ending in ? . !) are not headings: unchanged.
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'via', 'with'])

export function titleCase(s) {
  if (typeof s !== 'string' || /[?.!:]\s*$/.test(s)) return s
  const end = s.trimEnd().length
  return s.replace(/[A-Za-z][A-Za-z'’]*/g, (w, at) => {
    if (w !== w.toLowerCase()) return w
    const edge = at === 0 || at + w.length === end || /[:(]\s*$/.test(s.slice(0, at))
    if (!edge && SMALL.has(w)) return w
    return w[0].toUpperCase() + w.slice(1)
  })
}
