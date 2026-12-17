import { useCallback, useEffect, useState } from 'react'

// The new look (Hallmark's Dusk with Koko's rose-wine and champagne, src/styles/dusk.css), tried on the Login and
// Dashboard screens. Off by default; each person switches it on for themselves, and the choice stays in this browser.
const KEY = 'koko-look'
const EVENT = 'koko:look'
const read = () => { try { return localStorage.getItem(KEY) === 'dusk' } catch { return false } }

export function useNewLook() {
  const [on, setOn] = useState(read)
  useEffect(() => {
    const sync = () => setOn(read())
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  const toggle = useCallback(() => {
    try { localStorage.setItem(KEY, read() ? 'classic' : 'dusk') } catch { /* private mode */ }
    window.dispatchEvent(new Event(EVENT))
  }, [])
  return [on, toggle]
}

// The classes that turn the look on for a screen's root: Dusk is a dark look, so the screen's own dark variants
// (chips, badges, images) come with it
export const lookClass = (on) => (on ? 'look-dusk dark' : '')
