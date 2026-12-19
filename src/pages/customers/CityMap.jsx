import { useMemo } from 'react'
import { motion } from 'framer-motion'

// A dotted map of Pakistan with a glow on each city that has customers. The outline is simplified (it only has to
// read as Pakistan); cities without coordinates are left to the list beside it.
const OUTLINE = [
  [74.6, 37.05], [75.5, 36.9], [76.2, 36.3], [77.0, 35.6], [76.4, 35.0], [75.6, 34.6], [74.3, 34.1], [73.9, 33.3], [74.6, 32.8], [75.3, 32.3],
  [74.6, 31.9], [74.6, 31.1], [73.9, 30.4], [73.3, 29.9], [72.4, 28.8], [71.9, 27.9], [70.7, 27.8], [70.1, 27.2], [69.6, 26.6], [70.2, 25.7],
  [71.1, 24.4], [69.6, 24.3], [68.8, 23.9], [68.2, 23.7], [67.4, 24.0], [67.0, 24.8], [66.6, 25.4], [65.0, 25.3], [63.5, 25.2], [61.6, 25.2],
  [61.7, 26.0], [62.4, 26.6], [63.2, 26.7], [63.2, 27.2], [62.8, 27.3], [62.8, 28.2], [61.9, 28.6], [61.4, 29.3], [60.9, 29.8], [62.5, 29.4],
  [64.2, 29.5], [66.3, 29.9], [66.4, 30.9], [66.9, 31.3], [68.0, 31.7], [69.3, 31.9], [69.5, 33.0], [70.3, 33.4], [69.9, 34.0], [71.1, 34.4],
  [71.5, 35.0], [71.6, 36.0], [71.2, 36.4], [72.5, 36.8], [73.9, 37.0],
]
export const CITY_AT = {
  Karachi: [67.01, 24.86], Lahore: [74.35, 31.55], Islamabad: [73.05, 33.68], Rawalpindi: [73.07, 33.6], Faisalabad: [73.08, 31.42],
  Multan: [71.47, 30.2], Peshawar: [71.58, 34.01], Quetta: [67.0, 30.18], Sialkot: [74.53, 32.49], Gujranwala: [74.19, 32.16],
  Hyderabad: [68.37, 25.4], Sargodha: [72.67, 32.08], Bahawalpur: [71.68, 29.4], Sukkur: [68.86, 27.7], Abbottabad: [73.21, 34.15],
  Gujrat: [74.08, 32.57], Jhelum: [73.73, 32.94], Sahiwal: [73.1, 30.67], 'Rahim Yar Khan': [70.3, 28.42], Mardan: [72.04, 34.2],
  Larkana: [68.21, 27.56], Sheikhupura: [73.98, 31.71], Okara: [73.45, 30.81], 'Dera Ghazi Khan': [70.63, 30.05], 'Dera Ismail Khan': [70.9, 31.83],
  Mirpur: [73.75, 33.15], Muzaffarabad: [73.47, 34.37], Gilgit: [74.31, 35.92], Kasur: [74.45, 31.12], Chakwal: [72.85, 32.93],
  'Wah Cantt': [72.75, 33.8], 'Mandi Bahauddin': [73.49, 32.58], Daska: [74.35, 32.32], Gwadar: [62.32, 25.12], Nawabshah: [68.4, 26.24],
  Mingora: [72.36, 34.78], Murree: [73.39, 33.9], Attock: [72.36, 33.77], Khanewal: [71.93, 30.3], Vehari: [72.35, 30.04], Jhang: [72.32, 31.27],
  Chiniot: [72.98, 31.72], Hafizabad: [73.69, 32.07], Narowal: [74.87, 32.1], Mianwali: [71.53, 32.58], Kohat: [71.44, 33.59], 'Toba Tek Singh': [72.48, 30.97],
}
const W0 = 60.5, N0 = 37.4, KX = 0.866          // equirectangular, squeezed for latitude ~30°
const px = ([lon, lat]) => [(lon - W0) * KX, N0 - lat]
const W = (78 - W0) * KX, H = N0 - 23.4

function inside([x, y], poly) {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

export default function CityMap({ cities }) {
  const dots = useMemo(() => {
    const out = []
    for (let lat = 23.6; lat <= 37.2; lat += 0.36) for (let lon = 60.8; lon <= 77.6; lon += 0.36 / KX) if (inside([lon, lat], OUTLINE)) out.push(px([lon, lat]))
    return out
  }, [])
  const placed = cities.filter((c) => c.country === 'Pakistan' && CITY_AT[c.city])
  const max = Math.max(1, ...placed.map((c) => c.customers))
  return (
    <svg viewBox={`-0.4 -0.4 ${W + 0.8} ${H + 0.8}`} className="h-full w-full" role="img" aria-label="Customers by city on a map of Pakistan">
      <defs>
        <radialGradient id="city-glow">
          <stop offset="0%" stopColor="#F5EEDF" stopOpacity="1" />
          <stop offset="35%" stopColor="#DDC79C" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#7B2D45" stopOpacity="0" />
        </radialGradient>
      </defs>
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={0.075} fill="rgba(244,239,242,0.16)" />)}
      {placed.map((c, i) => {
        const [x, y] = px(CITY_AT[c.city])
        const r = 0.35 + Math.sqrt(c.customers / max) * 0.75
        return (
          <g key={c.city}>
            <title>{`${c.city}: ${c.customers} customer${c.customers === 1 ? '' : 's'}`}</title>
            <motion.circle cx={x} cy={y} r={r} fill="url(#city-glow)" initial={{ opacity: 0, scale: 0.3 }} animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, delay: 0.3 + i * 0.08, ease: [0.22, 1, 0.36, 1] }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
            <circle cx={x} cy={y} r={0.09} fill="#FBF8F2" />
          </g>
        )
      })}
    </svg>
  )
}
