import { useEffect, useRef } from 'react'
import { useReducedMotion } from 'framer-motion'
import { Plus, Minus, LocateFixed } from 'lucide-react'
import { placeOf, HOME } from './places'

// A dotted globe (cobe, WebGL) with a champagne glow on each city that has customers, bigger for more customers.
// It turns slowly on its own (not for "reduce motion"), can be dragged sideways and zoomed, and turns back to Pakistan.
const toAngles = ([lat, lng]) => [Math.PI - ((lng * Math.PI) / 180 - Math.PI / 2), (lat * Math.PI) / 180]
const TAU = Math.PI * 2
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

export default function GlobeMap({ cities }) {
  const canvas = useRef(null)
  const reduce = useReducedMotion()
  // Where the globe is facing; kept outside React so dragging doesn't re-render
  const view = useRef({ phi: toAngles(HOME)[0], theta: 0.35, scale: 1, target: null, drag: null })

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    let globe, alive = true, width = el.offsetWidth
    const ro = new ResizeObserver(() => { width = el.offsetWidth })
    ro.observe(el)
    const max = Math.max(1, ...cities.map((c) => c.customers))
    const markers = cities.map((c) => {
      const at = placeOf(c.city, c.country)
      return at && { location: at, size: 0.025 + Math.sqrt(c.customers / max) * 0.075 }
    }).filter(Boolean)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    import('cobe').then(({ default: createGlobe }) => {
      if (!alive) return
      globe = createGlobe(el, {
        devicePixelRatio: dpr, width: width * dpr, height: width * dpr,
        phi: view.current.phi, theta: view.current.theta,
        dark: 1, diffuse: 1.2, mapSamples: 16000, mapBrightness: 5, opacity: 0.9,
        baseColor: [0.24, 0.19, 0.26],      // ink, lifted so the land dots show
        markerColor: [0.87, 0.78, 0.61],    // champagne
        glowColor: [0.45, 0.2, 0.3],        // wine
        markers,
        onRender: (state) => {
          const v = view.current
          if (v.target) {
            v.phi += (v.target[0] - v.phi) * 0.08
            v.theta += (v.target[1] - v.theta) * 0.08
            if (Math.abs(v.target[0] - v.phi) < 0.002 && Math.abs(v.target[1] - v.theta) < 0.002) v.target = null
          } else if (!v.drag && !reduce) v.phi += 0.0022
          state.phi = v.phi
          state.theta = v.theta
          state.scale = v.scale
          state.width = width * dpr
          state.height = width * dpr
        },
      })
      el.style.opacity = '1'
    })
    return () => { alive = false; ro.disconnect(); globe?.destroy() }
  }, [cities, reduce])

  // Dragging: sideways turns the globe, up and down tilts it a little
  const down = (e) => { view.current.drag = { x: e.clientX, y: e.clientY, phi: view.current.phi, theta: view.current.theta }; view.current.target = null; e.currentTarget.setPointerCapture(e.pointerId) }
  const move = (e) => {
    const d = view.current.drag
    if (!d) return
    view.current.phi = d.phi + (e.clientX - d.x) / 160
    view.current.theta = clamp(d.theta + (e.clientY - d.y) / 300, -0.5, 0.9)
  }
  const up = () => { view.current.drag = null }
  const zoom = (by) => { view.current.scale = clamp(view.current.scale + by, 1, 2.2) }
  const home = () => {
    const v = view.current, [phi] = toAngles(HOME)
    v.target = [phi + TAU * Math.round((v.phi - phi) / TAU), 0.35]   // the short way round
    v.scale = 1
  }

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[22rem]">
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        className="h-full w-full cursor-grab opacity-0 transition-opacity duration-700 active:cursor-grabbing"
        style={{ touchAction: 'pan-y', contain: 'layout paint size' }} aria-label="Globe showing where customers are" role="img" />
      <div className="absolute bottom-1 right-1 flex flex-col gap-1">
        {[[Plus, 'Zoom in', () => zoom(0.3)], [Minus, 'Zoom out', () => zoom(-0.3)], [LocateFixed, 'Back to Pakistan', home]].map(([Icon, label, fn]) => (
          <button key={label} type="button" onClick={fn} title={label} aria-label={label}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/10 text-[#F4EFF2]/80 backdrop-blur transition hover:bg-white/20 hover:text-white">
            <Icon size={14} />
          </button>
        ))}
      </div>
    </div>
  )
}
