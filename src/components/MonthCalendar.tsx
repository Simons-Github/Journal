import { useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { addDays, fmtDate, isoDate, parseDate, today, weekday } from '../utils'
import { locale, t as tr } from '../i18n'

export interface CalendarItem { id: string; date: string; title: string; done?: boolean; overdue?: boolean }

/**
 * Monatskalender. Am Rechner stehen die Einträge in den Tagen (Drag & Drop, Doppelklick);
 * auf dem Handy zeigen Punkte, was ansteht, und der angetippte Tag listet es darunter.
 */
export function MonthCalendar({ items, onOpen, onMove, onCreate, hint }: {
  items: CalendarItem[]
  onOpen: (id: string) => void
  onMove: (id: string, date: string) => void
  onCreate?: (date: string) => void
  hint: string
}) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [drag, setDrag] = useState<string | null>(null)
  const t = today()
  const [selected, setSelected] = useState(t)
  const offset = (month.getDay() + 6) % 7
  const start = isoDate(new Date(month.getFullYear(), month.getMonth(), 1 - offset))
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const agenda = items.filter(x => x.date === selected)
  const go = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))
  const goToday = () => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setSelected(t) }

  return (
    <div className="calendar">
      <div className="cal-head">
        <strong>{month.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</strong>
        <span className="pager">
          <button className="chip" aria-label={tr('Zurück')} onClick={() => go(-1)}><ChevronLeft size={16} /></button>
          <button className="chip" onClick={goToday}>{tr('Heute')}</button>
          <button className="chip" aria-label={tr('Weiter')} onClick={() => go(1)}><ChevronRight size={16} /></button>
        </span>
      </div>
      <div className="cal-grid">
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(d => <div key={d} className="cal-wd">{tr(d)}</div>)}
        {days.map(d => (
          <div key={d} className={`cal-day ${parseDate(d).getMonth() === month.getMonth() ? '' : 'out'} ${d === t ? 'today' : ''} ${d === selected ? 'selected' : ''}`}
            onClick={() => setSelected(d)}
            onDoubleClick={() => onCreate?.(d)}
            onDragOver={e => e.preventDefault()}
            onDrop={() => { if (drag) onMove(drag, d); setDrag(null) }}>
            <button className="cal-num" aria-label={fmtDate(d)} aria-pressed={d === selected}>{parseDate(d).getDate()}</button>
            {items.filter(x => x.date === d).map(x => (
              <button key={x.id} draggable onDragStart={() => setDrag(x.id)} onClick={() => onOpen(x.id)}
                className={`cal-task ${x.done ? 'is-done' : ''} ${x.overdue ? 'overdue' : ''}`}>
                {x.title}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="cal-agenda">
        <div className="cal-agenda-head">
          <span>{weekday(selected)}, {fmtDate(selected)}</span>
          {onCreate && <button className="chip" onClick={() => onCreate(selected)}><Plus size={14} />Task</button>}
        </div>
        {agenda.length ? agenda.map(x => (
          <button key={x.id} className={`list-row ${x.done ? 'is-done' : ''} ${x.overdue ? 'overdue' : ''}`} onClick={() => onOpen(x.id)}>
            <span>{x.title}</span>
          </button>
        )) : <p className="empty">{tr('Nichts geplant.')}</p>}
      </div>
      <p className="hint cal-hint">{hint}</p>
    </div>
  )
}
