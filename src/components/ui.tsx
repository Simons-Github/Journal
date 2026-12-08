import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { CalendarRange, ChevronLeft, Moon, Sun, X } from 'lucide-react'
import { ALL_NAV, navFor } from '../nav'
import { leaveBehind, useSheetDrag } from './motion'
import { t } from '../i18n'

/** Übergeordnete Seite eines Eintrags oder Bereichs, für den Weg zurück */
export function parentOf(pathname: string) {
  const to = pathname.startsWith('/area/') ? '/areas' : /^\/(morgen|abend|woche|quiz)\/./.exec(pathname)?.[0].slice(0, -2)
  return ALL_NAV.find(i => i.to === to)
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return <Link to={to} className="back-link"><ChevronLeft size={18} strokeWidth={2} />{label}</Link>
}

/**
 * Seitenkopf: ruhiger Serifentitel, darunter eine kurze Beschreibung, rechts die Hauptaktion.
 * Ohne eigene Beschreibung (children) wird die aus der Navigation genommen.
 */
export function PageHeader({ title, actions, children }: { icon?: string; title: string; cover?: string; actions?: ReactNode; children?: ReactNode }) {
  const { pathname } = useLocation()
  const nav = navFor(pathname)
  const isNavPage = nav?.to === pathname
  const back = parentOf(pathname)
  const entry = /^\/(morgen|abend|woche)\/./.exec(pathname)?.[1]
  const EntryIcon = entry === 'morgen' ? Sun : entry === 'abend' ? Moon : CalendarRange
  return (
    <header className="page-header">
      {back && <BackLink to={back.to} label={back.label} />}
      {entry && (
        <div className="entry-badge"><EntryIcon size={15} strokeWidth={2} />{entry === 'morgen' ? 'Morning Journal' : entry === 'abend' ? 'Evening Journal' : 'Weekly Review'}</div>
      )}
      <div className="page-top">
        <div className="page-heading">
          {title && <h1 className="page-title">{title}</h1>}
          {children ?? (isNavPage && nav.description && <p className="lead">{t(nav.description)}</p>)}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
    </header>
  )
}

/**
 * Abschnitt: Überschrift steht auf dem Bogen, der Inhalt darunter in einer Gruppe.
 * `plain` lässt die Gruppe weg (für ruhigere Bereiche und Kartenraster).
 */
export function Section({ title, actions, children, className = '', plain = false }: { title?: string; icon?: string; actions?: ReactNode; children: ReactNode; className?: string; plain?: boolean }) {
  return (
    <section className={`section ${plain ? 'section-plain' : ''} ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h2 className="section-title">{t(title)}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      <div className="section-body">{children}</div>
    </section>
  )
}

/** Umschalter mit gleitender Markierung: eine Auswahl aus wenigen, gleichrangigen Ansichten */
export function Segmented<T extends string>({ options, value, onChange, label, radio = false }: {
  options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; label?: string; radio?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const box = ref.current!, mark = thumb.current!
    // Läuft die Auswahl über den Rand, blendet er aus: so sieht man, dass es weitergeht
    const edges = () => {
      box.classList.toggle('more-start', box.scrollLeft > 2)
      box.classList.toggle('more-end', box.scrollLeft + box.clientWidth < box.scrollWidth - 2)
    }
    const place = () => {
      const on = box.querySelector<HTMLElement>('.tab.active')
      if (!on) return
      mark.style.width = `${on.offsetWidth}px`
      mark.style.transform = `translateX(${on.offsetLeft}px)`
      // Ausgewähltes in den sichtbaren Bereich holen, ohne die Seite zu verschieben
      const left = on.offsetLeft - 3, right = on.offsetLeft + on.offsetWidth + 3
      if (left < box.scrollLeft) box.scrollLeft = left
      else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth
      edges()
    }
    place()
    box.addEventListener('scroll', edges, { passive: true })
    const ro = new ResizeObserver(place)
    ro.observe(box)
    box.querySelectorAll('.tab').forEach(b => ro.observe(b))
    // Erst nach dem ersten Platzieren gleitet die Markierung
    const frame = requestAnimationFrame(() => mark.classList.add('ready'))
    return () => { ro.disconnect(); cancelAnimationFrame(frame); box.removeEventListener('scroll', edges) }
  }, [value, options.length])

  return (
    <div ref={ref} className="tabs" role={radio ? 'radiogroup' : 'tablist'} aria-label={label}>
      <span ref={thumb} className="tab-thumb" aria-hidden />
      {options.map(o => (
        <button key={o.value} type="button" role={radio ? 'radio' : 'tab'} aria-checked={radio ? o.value === value : undefined}
          aria-selected={radio ? undefined : o.value === value} className={o.value === value ? 'tab active' : 'tab'} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly T[]; value: T; onChange: (t: T) => void }) {
  return <Segmented options={tabs.map(tab => ({ value: tab, label: t(tab) }))} value={value} onChange={onChange} />
}

/** Ein/Aus für Einstellungen an einem Eintrag (Abhaken bleibt Aufgaben und Habits vorbehalten) */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden />
    </label>
  )
}

export function Check({ checked, onChange, label, strike = true }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; strike?: boolean }) {
  return (
    <label className={`check ${checked && strike ? 'is-done' : ''}`}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="box" aria-hidden><svg viewBox="0 0 12 12"><path d="M2.5 6.3l2.4 2.4 4.6-5" /></svg></span>
      {label !== undefined && <span className="check-label">{label}</span>}
    </label>
  )
}

export function Stars({ value, onChange }: { value: number; onChange?: (v: number) => void }) {
  return (
    <span className="stars" aria-label={t('{n} von 5 Sternen', { n: value })}>
      {[1, 2, 3, 4, 5].map(i => onChange ? (
        <button key={i} type="button" className={i <= value ? 'star on' : 'star'} aria-label={t('{n} Sterne', { n: i })}
          onClick={e => { e.stopPropagation(); onChange(i === value ? 0 : i) }}>★</button>
      ) : (
        <span key={i} className={i <= value ? 'star on' : 'star'} aria-hidden>★</span>
      ))}
    </span>
  )
}

export function Pill({ children, tone = 'gray' }: { children: ReactNode; tone?: string }) {
  return <span className={`pill tone-${tone}`}>{children}</span>
}

export const statusTone: Record<string, string> = {
  'To Do': 'red', Doing: 'orange', Done: 'green', 'On Hold': 'gray',
  Hoch: 'red', Mittel: 'orange', Gering: 'green',
  Idee: 'gray', 'Am Lesen': 'orange', Fertig: 'green',
}

export function Progress({ value }: { value: number }) {
  return (
    <span className="progress">
      <span className="bar"><span style={{ width: `${Math.min(100, value)}%` }} /></span>
      <span className="pct">{value} %</span>
    </span>
  )
}

export function AutoText({ value, onChange, placeholder, className = '', minRows = 3, label, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; minRows?: number; label?: string; autoFocus?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // Steht Text über (max-height), nicht erst zusammenklappen: sonst springt die Scrollposition
    if (el.scrollHeight <= el.clientHeight) el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [value])
  return <textarea ref={ref} rows={minRows} className={`autotext ${className}`} value={value} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} onChange={e => onChange(e.target.value)} />
}

/** Letzter Zeigerort: von dort aus öffnet sich ein Dialog */
let origin: { x: number; y: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', e => { origin = { x: e.clientX, y: e.clientY } }, true)
  window.addEventListener('keydown', () => { origin = null }, true)
}

/** Dialog: am Rechner ein Fenster, auf dem Handy ein Blatt von unten, das sich wegziehen lässt */
export function Modal({ onClose, children, wide }: { onClose: () => void; children: ReactNode; wide?: boolean }) {
  const backdrop = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const [from] = useState(() => origin)
  useSheetDrag(sheet, onClose)
  useLayoutEffect(() => {
    const el = sheet.current!, outer = backdrop.current!
    if (from) {
      const r = el.getBoundingClientRect()
      el.style.transformOrigin = `${from.x - r.left}px ${from.y - r.top}px`
    }
    return () => leaveBehind(outer)
  }, [from])
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  // Direkt am body: so erbt der Dialog weder Stile noch Bezugsrahmen der Stelle, an der er geöffnet wird
  return createPortal(
    <div ref={backdrop} className="modal-backdrop" onMouseDown={onClose}>
      <div ref={sheet} className={`modal ${wide ? 'wide' : ''}`} onMouseDown={e => e.stopPropagation()} role="dialog" aria-modal>
        <div className="sheet-grab" data-grab aria-hidden />
        <button className="modal-close" onClick={onClose} aria-label={t('Schließen')}><X size={17} strokeWidth={2.2} /></button>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** Misst ein Element, damit SVG-Beschriftungen in echter Pixelgröße bleiben */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="prop">
      <div className="prop-label">{label}</div>
      <div className="prop-value">{children}</div>
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{typeof children === 'string' ? t(children) : children}</div>
}

export function AddRow({ onClick, children = 'Neu' }: { onClick: () => void; children?: ReactNode }) {
  return <button className="add-row" onClick={onClick}>+ {typeof children === 'string' ? t(children) : children}</button>
}
