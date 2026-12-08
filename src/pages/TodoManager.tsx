import { useState } from 'react'
import { Plus } from 'lucide-react'
import { MonthCalendar } from '../components/MonthCalendar'
import { PRIORITIES, useStore } from '../store'
import { addDays, parseDate, today } from '../utils'
import { useEditor } from '../components/Editor'
import { ProjectBoard, ProjectTable } from '../components/Boards'
import { TaskList } from '../components/TaskList'
import { PageHeader, Pill, Section, Tabs, statusTone } from '../components/ui'
import { locale, t as tr } from '../i18n'

const VIEWS = ['Eingang', 'Heute', 'Morgen', 'Nächste 7 Tage', 'Später', 'Nach Priorität', 'Alle', 'Erledigt', 'Zeitleiste'] as const
const PVIEWS = ['Board', 'Tabelle', 'Archiv'] as const

export default function TodoManager() {
  const { db } = useStore()
  const ed = useEditor()
  const [v, setV] = useState<(typeof VIEWS)[number]>('Heute')
  const [pv, setPv] = useState<(typeof PVIEWS)[number]>('Board')
  const t = today(), tm = addDays(t, 1), w = addDays(t, 7)
  const open = db.tasks.filter(x => !x.done)
  const lists: Record<string, typeof open> = {
    'Eingang': open.filter(x => !x.due && !x.projectId),
    Heute: open.filter(x => x.due && x.due <= t),
    Morgen: open.filter(x => x.due === tm),
    'Nächste 7 Tage': open.filter(x => x.due && x.due <= w),
    'Später': open.filter(x => !x.due || x.due > w),
    'Alle': db.tasks,
    Erledigt: db.tasks.filter(x => x.done),
  }
  const defaults: Record<string, string | undefined> = { Heute: t, Morgen: tm, 'Nächste 7 Tage': t }

  return (
    <>
      <PageHeader icon="☑️" title="Tasks" cover="todo"
        actions={<button className="btn primary" onClick={() => ed.createTask({ due: defaults[v] })}><Plus size={16} />{tr('Neuer Task')}</button>} />
      <Section plain>
        <Tabs tabs={VIEWS} value={v} onChange={setV} />
        {v === 'Zeitleiste' ? <Timeline /> : (
          <div className="group">
            {v === 'Nach Priorität' ? (
              <div className="prio-groups">
                {PRIORITIES.map(p => {
                  const list = open.filter(x => x.priority === p)
                  return (
                    <div key={p || 'none'} className="prio-group">
                      <div className="prio-head"><Pill tone={statusTone[p] || 'gray'}>{p ? tr(p) : tr('Ohne Priority')}</Pill><span className="muted">{list.length}</span></div>
                      {list.length > 0 && <TaskList tasks={list} />}
                    </div>
                  )
                })}
              </div>
            ) : <TaskList tasks={lists[v]} />}
          </div>
        )}
      </Section>

      <Section title="Projects" icon="🏗️">
        <Tabs tabs={PVIEWS} value={pv} onChange={setPv} />
        {pv === 'Board' && <ProjectBoard projects={db.projects.filter(p => !p.archived)} />}
        {pv === 'Tabelle' && <ProjectTable projects={db.projects.filter(p => !p.archived)} />}
        {pv === 'Archiv' && <ProjectTable projects={db.projects.filter(p => p.archived)} />}
      </Section>

      <Section title="Kalender" icon="📅"><TaskCalendar /></Section>
    </>
  )
}

function TaskCalendar() {
  const { db, patch } = useStore()
  const ed = useEditor()
  return (
    <MonthCalendar
      items={db.tasks.filter(x => x.due).map(x => ({ id: x.id, date: x.due!, title: x.title || tr('Unbenannt'), done: x.done }))}
      onOpen={id => ed.open('task', id)} onMove={(id, due) => patch('tasks', id, { due })} onCreate={due => ed.createTask({ due })}
      hint={tr('Doppelklick auf einen Tag legt einen Task an. Tasks lassen sich per Drag & Drop verschieben.')} />
  )
}

/** Timeline: offene Tasks der nächsten 14 Tage, eine Zeile pro Projekt (Überfälliges in der ersten Spalte) */
function Timeline() {
  const { db, patch } = useStore()
  const ed = useEditor()
  const [drag, setDrag] = useState<string | null>(null)
  const t = today()
  const days = Array.from({ length: 14 }, (_, i) => addDays(t, i))
  const last = days[days.length - 1]
  const open = db.tasks.filter(x => !x.done && x.due && x.due <= last)
  const rows = [
    ...db.projects.filter(p => !p.archived).map(p => ({ id: p.id, label: `${p.name || tr('Unbenannt')}` })),
    { id: '', label: tr('Ohne Projekt') },
  ].map(r => ({ ...r, tasks: open.filter(x => (x.projectId || '') === r.id) })).filter(r => r.tasks.length)
  const cellTasks = (tasks: typeof open, d: string, i: number) => tasks.filter(x => x.due === d || (i === 0 && x.due! < t))
  return (
    <>
      <div className="timeline" style={{ gridTemplateColumns: `minmax(150px, 1.4fr) repeat(14, minmax(84px, 1fr))` }}>
        <div className="tl-cell tl-head tl-label">{tr('Projekt')}</div>
        {days.map(d => (
          <div key={d} className={`tl-cell tl-head ${d === t ? 'today' : ''}`}>
            {parseDate(d).toLocaleDateString(locale(), { weekday: 'short' })}<br />{parseDate(d).getDate()}.{parseDate(d).getMonth() + 1}.
          </div>
        ))}
        {rows.map(r => [
          <div key={r.id + 'l'} className="tl-cell tl-label">{r.label}</div>,
          ...days.map((d, i) => (
            <div key={r.id + d} className={`tl-cell ${d === t ? 'today' : ''}`}
              onDragOver={e => e.preventDefault()}
              onDrop={() => { if (drag) patch('tasks', drag, { due: d, projectId: r.id || undefined }); setDrag(null) }}>
              {cellTasks(r.tasks, d, i).map(x => (
                <button key={x.id} draggable onDragStart={() => setDrag(x.id)} onClick={() => ed.open('task', x.id)}
                  className={`cal-task ${x.due! < t ? 'overdue' : ''}`}>{x.title || tr('Unbenannt')}</button>
              ))}
            </div>
          )),
        ])}
      </div>
      {!rows.length && <p className="muted">{tr('Keine offenen Tasks mit Datum in den nächsten 14 Tagen.')}</p>}
      <p className="hint">{tr('Tasks per Drag & Drop auf einen anderen Tag oder in ein anderes Projekt ziehen. Überfällige Tasks stehen rot in der ersten Spalte.')}</p>
    </>
  )
}
