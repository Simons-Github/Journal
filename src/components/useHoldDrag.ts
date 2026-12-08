import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react'

const HOLD_MS = 350
/** So weit darf der Zeiger wackeln, bevor es als Ziehen (Maus) oder Scrollen (Finger) gilt */
const SLOP = 8
/** Abstand zum Rand, ab dem beim Ziehen mitgescrollt wird; unten liegt auf dem Handy die Leiste */
const EDGE_TOP = 80, EDGE_BOTTOM = 120

export interface Drag { id: string; x: number; y: number; over: string | null }

/**
 * Ziehen per Maus oder nach langem Drücken per Finger, auf Elemente mit `data-drop="<Ziel>"`.
 * Eigene Zeiger-Ereignisse, weil das native Drag & Drop auf Touch-Geräten nicht verlässlich ist.
 */
export function useHoldDrag(onDrop: (id: string, target: string) => void) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const active = useRef(false)
  const stop = useRef<() => void>(undefined)
  const drop = useRef(onDrop)
  drop.current = onDrop

  useEffect(() => {
    // Muss schon vor der Berührung angemeldet sein, sonst scrollt iOS trotz Ziehen
    const noScroll = (e: TouchEvent) => { if (active.current) e.preventDefault() }
    window.addEventListener('touchmove', noScroll, { passive: false })
    return () => { window.removeEventListener('touchmove', noScroll); stop.current?.() }
  }, [])

  const start = (id: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return
    stop.current?.()
    const { pointerId, pointerType } = e
    const from = { x: e.clientX, y: e.clientY }
    let at = from
    let frame = 0

    const targetAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? null
    const show = () => setDrag({ id, ...at, over: targetAt(at.x, at.y) })
    const scroll = () => {
      const step = at.y < EDGE_TOP ? -12 : at.y > window.innerHeight - EDGE_BOTTOM ? 12 : 0
      if (step) { window.scrollBy(0, step); show() }
      frame = requestAnimationFrame(scroll)
    }
    const begin = () => {
      clearTimeout(timer)
      active.current = true
      window.getSelection()?.removeAllRanges()
      show()
      frame = requestAnimationFrame(scroll)
    }
    // Die Maus zieht erst bei Bewegung, damit ein langsamer Klick den Stapel weiterhin öffnet
    const timer = pointerType === 'mouse' ? undefined : setTimeout(begin, HOLD_MS)

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      at = { x: ev.clientX, y: ev.clientY }
      if (active.current) return show()
      if (Math.hypot(at.x - from.x, at.y - from.y) < SLOP) return
      if (pointerType === 'mouse') begin()
      else end() // Wischen vor Ablauf der Haltezeit ist Scrollen
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (active.current) {
        const target = targetAt(ev.clientX, ev.clientY)
        if (target !== null) drop.current(id, target)
        // Der Klick nach dem Loslassen darf den Stapel nicht öffnen
        const swallow = (c: Event) => { c.preventDefault(); c.stopPropagation() }
        window.addEventListener('click', swallow, true)
        setTimeout(() => window.removeEventListener('click', swallow, true), 0)
      }
      end()
    }
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) end() }
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') end() }
    const noMenu = (ev: Event) => ev.preventDefault()

    function end() {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      active.current = false
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
      window.removeEventListener('contextmenu', noMenu)
      setDrag(null)
    }
    stop.current = end
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    // Android öffnet sonst beim langen Drücken das Link-Menü
    if (pointerType !== 'mouse') window.addEventListener('contextmenu', noMenu)
  }

  return { drag, start }
}
