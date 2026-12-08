import { RefObject, useEffect, useRef } from 'react'

/**
 * Bewegung nach Apples Modell: Federn mit Dämpfung und Antwortzeit statt fester Dauer.
 * Sie starten am aktuellen Wert, übernehmen die Geschwindigkeit und lassen sich jederzeit anhalten.
 */
export function spring(from: number, to: number, velocity: number, onUpdate: (v: number) => void,
  { damping = 1, response = 0.32, onRest }: { damping?: number; response?: number; onRest?: () => void } = {}) {
  const k = (2 * Math.PI / response) ** 2
  const c = (4 * Math.PI * damping) / response
  let x = from, v = velocity, last = performance.now()
  let frame = requestAnimationFrame(function step(now) {
    let dt = Math.min(0.064, (now - last) / 1000)
    last = now
    while (dt > 0) {
      const h = Math.min(dt, 0.004)
      v += (-k * (x - to) - c * v) * h
      x += v * h
      dt -= h
    }
    if (Math.abs(x - to) < 0.5 && Math.abs(v) < 20) { onUpdate(to); onRest?.(); return }
    onUpdate(x)
    frame = requestAnimationFrame(step)
  })
  return () => cancelAnimationFrame(frame)
}

/** Wo eine Bewegung mit dieser Geschwindigkeit (px/s) ausrollen würde */
const project = (velocity: number, rate = 0.99) => (velocity / 1000) * rate / (1 - rate)

/** Widerstand hinter der Grenze: je weiter, desto weniger folgt das Element */
const rubberband = (over: number, size: number) => (over * size * 0.55) / (size + 0.55 * Math.abs(over))

/**
 * Blatt am unteren Rand, das sich am Griff (`[data-grab]`) herunterziehen lässt.
 * Beim Loslassen entscheidet der Schwung, ob es schließt oder zurückfedert.
 */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, onDismiss: () => void, active = true) {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss

  useEffect(() => {
    const sheet = ref.current
    if (!sheet || !active) return
    const backdrop = sheet.parentElement!
    let y = 0
    let stop: (() => void) | undefined

    const set = (v: number) => {
      y = v
      sheet.style.transform = v ? `translateY(${v}px)` : ''
      backdrop.style.setProperty('--scrim', String(Math.max(0, Math.min(1, 1 - v / sheet.offsetHeight))))
    }

    const down = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      if (!e.isPrimary || e.button !== 0 || !target.closest('[data-grab]') || target.closest('button, a, input')) return
      if (!window.matchMedia('(max-width: 860px)').matches) return
      // Auch mitten in einer Bewegung greifbar: vom sichtbaren Stand aus weiter
      const shown = new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42
      stop?.()
      sheet.style.animation = 'none'
      set(shown)
      const grab = e.clientY - shown
      let trail = [{ t: e.timeStamp, y: e.clientY }]
      sheet.setPointerCapture(e.pointerId)

      const move = (ev: PointerEvent) => {
        const raw = ev.clientY - grab
        set(raw < 0 ? rubberband(raw, sheet.offsetHeight) : raw)
        trail = [...trail.filter(p => ev.timeStamp - p.t < 100), { t: ev.timeStamp, y: ev.clientY }]
      }
      const up = (ev: PointerEvent) => {
        sheet.removeEventListener('pointermove', move)
        sheet.removeEventListener('pointerup', up)
        sheet.removeEventListener('pointercancel', up)
        const first = trail[0]
        const v = ev.timeStamp - first.t > 8 ? ((ev.clientY - first.y) / (ev.timeStamp - first.t)) * 1000 : 0
        const height = sheet.offsetHeight
        if (ev.type === 'pointerup' && y + project(v) > height / 2) {
          stop = spring(y, height + 40, v, set, {
            // Schon aus dem Bild: das Schließen braucht keine zweite Ausblendung
            onRest: () => { backdrop.dataset.gone = '1'; dismiss.current() },
          })
        } else stop = spring(y, 0, v, set, { damping: Math.abs(v) > 300 ? 0.8 : 1 })
      }
      sheet.addEventListener('pointermove', move)
      sheet.addEventListener('pointerup', up)
      sheet.addEventListener('pointercancel', up)
    }

    sheet.addEventListener('pointerdown', down)
    return () => { stop?.(); sheet.removeEventListener('pointerdown', down) }
  }, [ref, active])
}

/**
 * Verschwindet auf demselben Weg, auf dem es kam: Beim Entfernen bleibt kurz eine Kopie stehen,
 * die ausblendet. So gilt das für jeden Weg des Schließens, ohne die Eingabe zu blockieren.
 */
export function leaveBehind(node: HTMLElement) {
  const scroll = node.scrollTop
  queueMicrotask(() => {
    if (node.isConnected || node.dataset.gone) return
    const ghost = node.cloneNode(true) as HTMLElement
    ghost.classList.add('leaving')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    document.body.append(ghost)
    ghost.scrollTop = scroll
    setTimeout(() => ghost.remove(), 240)
  })
}
