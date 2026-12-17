import { useCallback, useEffect, useState } from 'react'

// The new look (Hallmark's Furrow with Koko wine, src/styles/furrow.css), tried on the Login and Dashboard screens.
// Off by default; each person switches it on for themselves, and the choice stays in this browser.
const KEY = 'koko-look'
const EVENT = 'koko:look'
const read = () => { try { return localStorage.getItem(KEY) === 'furrow' } catch { return false } }

export function useNewLook() {
  const [on, setOn] = useState(read)
  useEffect(() => {
    const sync = () => setOn(read())
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  const toggle = useCallback(() => {
    try { localStorage.setItem(KEY, read() ? 'classic' : 'furrow') } catch { /* private mode */ }
    window.dispatchEvent(new Event(EVENT))
  }, [])
  return [on, toggle]
}

// The class that turns the look on for a screen's root
export const lookClass = (on) => (on ? 'look-furrow' : '')
