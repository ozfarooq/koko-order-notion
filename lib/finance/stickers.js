// Finds the coloured sticker notes on a receipt picture ("Aug 26 Week 2 Tailor Salary - 13000" in yellow or lime
// on an olive / green block, written on the phone before the picture is shared) and turns each into a clean,
// straight black-on-white image the text reader can read. Read as part of the whole picture they come out as
// noise: the text is tilted, light on dark, and sits over the receipt's own text.
// Pure functions over RGBA pixels ({ width, height, data }), shared by the browser and the tests; no outside service.

// Hue 0-360, saturation and value 0-1
function hsv(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let h = 0
  if (d) h = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4)
  return [h < 0 ? h + 360 : h, max ? d / max : 0, max / 255]
}
// The sticker block: a dark, strongly coloured brown / olive / green / teal / blue
const isBlock = (h, s, v) => h >= 30 && h <= 215 && s >= 0.45 && v >= 0.15 && v <= 0.6
// The sticker's writing: bright orange, yellow, lime, green, mint or cyan (a receipt's own text is black, white or grey)
const inkOf = (h, s, v) => (h >= 26 && h <= 215 && s >= 0.3 && v >= 0.55 ? Math.min(1, (v - 0.5) / 0.3) * Math.min(1, s / 0.5) : 0)

const CELL = 6

// -> { stickers: [{ x, y, w, h, angle, image }], cleaned } ; cleaned is the picture with the stickers painted out
// (so the receipt's own text reads without the sticker on top)
export function findStickers(img) {
  const { width: W, height: H, data } = img
  const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL)
  const block = new Uint8Array(W * H), ink = new Float32Array(W * H), inkHue = new Uint16Array(W * H)
  const cellBlock = new Uint16Array(gw * gh), cellInk = new Uint16Array(gw * gh), cellHue = new Float32Array(gw * gh)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, [h, s, v] = hsv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    const c = Math.floor(y / CELL) * gw + Math.floor(x / CELL)
    if (isBlock(h, s, v)) { block[i] = 1; cellBlock[c]++; cellHue[c] += h }
    const k = inkOf(h, s, v)
    if (k > 0) { ink[i] = k; inkHue[i] = h; cellInk[c]++ }
  }
  // A cell is sticker when it is mostly block colour, or block colour with writing on it; its hue is the block's
  const full = CELL * CELL
  const hue = new Float32Array(gw * gh).fill(-1)
  for (let c = 0; c < gw * gh; c++) {
    if (cellBlock[c] >= full * 0.3 || (cellBlock[c] >= full * 0.08 && cellBlock[c] + cellInk[c] >= full * 0.4)) hue[c] = cellHue[c] / cellBlock[c]
  }
  // Close small gaps (letters cut the block into pieces); a filled gap takes the hue next to it
  const grown = new Float32Array(hue)
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    const hc = hue[cy * gw + cx]
    if (hc < 0) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = cx + dx, y = cy + dy
      if (x >= 0 && y >= 0 && x < gw && y < gh && grown[y * gw + x] < 0) grown[y * gw + x] = hc
    }
  }
  // Group touching cells of a similar colour: an olive sticker on a teal page is its own group
  const label = new Int32Array(gw * gh).fill(-1)
  const groups = []
  for (let c0 = 0; c0 < gw * gh; c0++) {
    if (grown[c0] < 0 || label[c0] >= 0) continue
    const g = { x0: gw, y0: gh, x1: 0, y1: 0, block: 0, hue: grown[c0], n: 1 }
    const stack = [c0]; label[c0] = groups.length
    while (stack.length) {
      const c = stack.pop(), cx = c % gw, cy = (c - cx) / gw
      g.x0 = Math.min(g.x0, cx); g.y0 = Math.min(g.y0, cy); g.x1 = Math.max(g.x1, cx); g.y1 = Math.max(g.y1, cy)
      g.block += cellBlock[c]
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = cx + dx, y = cy + dy, n = y * gw + x
        // against the group's own colour so far, so mixed cells along an edge can't chain two colours together
        if (x >= 0 && y >= 0 && x < gw && y < gh && grown[n] >= 0 && label[n] < 0 && Math.abs(grown[n] - g.hue) <= 25) {
          label[n] = groups.length; stack.push(n); g.hue += (grown[n] - g.hue) / ++g.n
        }
      }
    }
    groups.push(g)
  }

  const cleaned = new Uint8ClampedArray(data)
  const stickers = []
  for (const [gi, g] of groups.entries()) {
    const x = g.x0 * CELL, y = g.y0 * CELL, w = Math.min(W, (g.x1 + 1) * CELL) - x, h = Math.min(H, (g.y1 + 1) * CELL) - y
    // Big enough to hold a word, and really a block (a green tick, a teal header or a coloured page is not)
    if (g.block < 1500 || w < 60 || h < 24 || g.block > W * H * 0.2) continue
    const mine = (xx, yy) => label[Math.floor(yy / CELL) * gw + Math.floor(xx / CELL)] === gi
    // The sticker's writing is one colour: keep the ink of the main hue (a receipt's blue lines under it are not writing)
    const bins = new Float32Array(24)
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { const i = yy * W + xx; if (ink[i] > 0.5 && mine(xx, yy)) bins[Math.floor(inkHue[i] / 15)] += 1 }
    let top = 0
    for (let k = 1; k < 24; k++) if (bins[k] + (bins[k - 1] || 0) > bins[top] + (bins[top - 1] || 0)) top = k
    const centre = top * 15
    const own = new Float32Array(w * h)
    const pts = []
    let inkCount = 0
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const i = yy * W + xx
      if (!mine(xx, yy) || !ink[i] || Math.abs(inkHue[i] - centre) > 30) continue
      own[(yy - y) * w + (xx - x)] = ink[i]
      if (ink[i] > 0.5) { pts.push(xx - x, yy - y); inkCount++ }
    }
    // Writing covers part of a sticker, never most of it or almost none
    if (inkCount < 300 || inkCount > g.block * 1.5 || inkCount < g.block * 0.04) continue
    const angle = skewOf(pts)
    stickers.push({ x, y, w, h, angle, image: straighten(own, w, h, angle) })
    // Paint the sticker out of the picture with the colour around it
    const bg = surround(data, W, H, x, y, w, h)
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      if (!mine(xx, yy)) continue
      const i = (yy * W + xx) * 4
      if (block[yy * W + xx] || own[(yy - y) * w + (xx - x)] > 0) { cleaned[i] = bg[0]; cleaned[i + 1] = bg[1]; cleaned[i + 2] = bg[2] }
    }
  }
  stickers.sort((a, b) => a.y - b.y || a.x - b.x)
  return { stickers, cleaned: { width: W, height: H, data: cleaned } }
}

// The tilt of the writing: the angle at which the rows of ink line up best (sharpest row profile)
function skewOf(pts) {
  const score = (deg) => {
    const t = (deg * Math.PI) / 180, sin = Math.sin(t), cos = Math.cos(t)
    const rows = new Map()
    for (let i = 0; i < pts.length; i += 2) {
      const r = Math.round((pts[i + 1] * cos - pts[i] * sin) / 2)
      rows.set(r, (rows.get(r) || 0) + 1)
    }
    let s = 0
    for (const v of rows.values()) s += v * v
    return s
  }
  let best = 0, bestScore = -1
  for (let d = -30; d <= 30; d += 1.5) { const s = score(d); if (s > bestScore) { bestScore = s; best = d } }
  for (let d = best - 1.2; d <= best + 1.2; d += 0.3) { const s = score(d); if (s > bestScore) { bestScore = s; best = d } }
  return Math.round(best * 10) / 10
}

// The sticker's writing turned level, black on white, a little larger and with a white margin
function straighten(ink, w, h, angle) {
  const scale = 1.5, pad = 24
  const t = (-angle * Math.PI) / 180, sin = Math.sin(t), cos = Math.cos(t)
  const ow = Math.ceil((Math.abs(w * cos) + Math.abs(h * sin)) * scale) + pad * 2
  const oh = Math.ceil((Math.abs(w * sin) + Math.abs(h * cos)) * scale) + pad * 2
  const out = new Uint8ClampedArray(ow * oh * 4)
  const cx = w / 2, cy = h / 2
  for (let oy = 0; oy < oh; oy++) for (let ox = 0; ox < ow; ox++) {
    // Back from the output pixel to the source (bilinear)
    const ux = (ox - ow / 2) / scale, uy = (oy - oh / 2) / scale
    const sx = ux * cos + uy * sin + cx, sy = -ux * sin + uy * cos + cy
    let k = 0
    const fx = Math.floor(sx), fy = Math.floor(sy)
    if (fx >= 0 && fy >= 0 && fx < w - 1 && fy < h - 1) {
      const ax = sx - fx, ay = sy - fy, i = fy * w + fx
      k = ink[i] * (1 - ax) * (1 - ay) + ink[i + 1] * ax * (1 - ay) + ink[i + w] * (1 - ax) * ay + ink[i + w + 1] * ax * ay
    }
    const v = 255 - Math.round(Math.min(1, k * 1.3) * 255), o = (oy * ow + ox) * 4
    out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255
  }
  return { width: ow, height: oh, data: out }
}

// The usual colour just outside a box (the receipt or page behind the sticker)
function surround(data, W, H, x, y, w, h) {
  const seen = new Map()
  const add = (xx, yy) => {
    if (xx < 0 || yy < 0 || xx >= W || yy >= H) return
    const i = (yy * W + xx) * 4, key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4)
    const e = seen.get(key) || { n: 0, r: 0, g: 0, b: 0 }
    e.n++; e.r += data[i]; e.g += data[i + 1]; e.b += data[i + 2]; seen.set(key, e)
  }
  for (let xx = x; xx < x + w; xx += 3) { add(xx, y - 3); add(xx, y + h + 2) }
  for (let yy = y; yy < y + h; yy += 3) { add(x - 3, yy); add(x + w + 2, yy) }
  let best = null
  for (const e of seen.values()) if (!best || e.n > best.n) best = e
  return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : [255, 255, 255]
}
