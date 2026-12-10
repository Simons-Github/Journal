import { APP_HEADER, SIGNATURE_HEADER, signRequest } from './hub-protocol.js'

/**
 * Ereignisse des Journals für den Berger Labs Hub („Habit abgehakt“, „Task erledigt“).
 * Sie entstehen aus dem Unterschied zwischen altem und neuem Workspace, egal ob die
 * App, Claude Code (MCP) oder ein anderes Gerät gespeichert hat. Änderungen, die der Hub
 * selbst auslöst, melden nichts zurück (siehe backend(…, 'Hub')), damit kein Kreislauf entsteht.
 */
export interface HubEvent { id: string; type: string; occurredAt: string; data: Record<string, string | number> }

type Json = Record<string, unknown>
interface HabitLite { id: string; name?: string; routine?: string; kind?: string }
interface TaskLite { id: string; title?: string; done?: boolean; due?: string; priority?: string; doneAt?: string }

/** Nur jüngere Tage melden: ein Import alter Daten soll keine Lawine auslösen */
const MAX_AGE_DAYS = 7
/** Obergrenze je Speichern */
const MAX_EVENTS = 20

const list = <T>(d: Json, key: string): T[] => (Array.isArray(d[key]) ? (d[key] as T[]) : [])
const log = (d: Json): Record<string, string[]> =>
  d.habitLog && typeof d.habitLog === 'object' && !Array.isArray(d.habitLog) ? (d.habitLog as Record<string, string[]>) : {}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

export function diffHubEvents(before: Json, after: Json, now = new Date()): HubEvent[] {
  const events: HubEvent[] = []
  const occurredAt = now.toISOString()
  const oldest = isoDay(new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000))
  // Einen Tag Puffer nach vorn: der Nutzer kann in einer Zeitzone vor UTC sein
  const newest = isoDay(new Date(now.getTime() + 86_400_000))

  const habits = new Map(list<HabitLite>(after, 'habits').map(h => [h.id, h]))
  const oldLog = log(before)
  for (const [date, ids] of Object.entries(log(after))) {
    if (!DAY.test(date) || date < oldest || date > newest || !Array.isArray(ids)) continue
    const had = new Set(oldLog[date] ?? [])
    for (const id of ids) {
      const habit = habits.get(id)
      // Schlechte Gewohnheiten („nicht rauchen“ usw.) werden anders gezählt: nur gute melden
      if (had.has(id) || !habit || habit.kind === 'bad') continue
      events.push({
        id: `habit:${id}:${date}`,
        type: 'habit_completed',
        occurredAt,
        data: { date, habit: id, habit_name: habit.name ?? '', routine: habit.routine ?? 'morgen' },
      })
    }
  }

  const wasDone = new Set(list<TaskLite>(before, 'tasks').filter(t => t.done).map(t => t.id))
  for (const task of list<TaskLite>(after, 'tasks')) {
    if (!task.done || wasDone.has(task.id)) continue
    const date = task.doneAt && DAY.test(task.doneAt.slice(0, 10)) ? task.doneAt.slice(0, 10) : isoDay(now)
    if (date < oldest) continue
    events.push({
      id: `task:${task.id}`,
      type: 'task_completed',
      occurredAt,
      data: { date, title: task.title ?? '', due: task.due ?? '', priority: task.priority ?? '' },
    })
  }

  return events.slice(0, MAX_EVENTS)
}

/**
 * Meldet Ereignisse an den Hub, wenn HUB_URL/HUB_SECRET gesetzt sind. Wirft nie: Speichern
 * im Journal darf nicht vom Hub abhängen. Ein nicht verknüpfter Nutzer bekommt vom Hub
 * „202 linked:false“; dann wird der Rest übersprungen.
 */
export async function sendHubEvents(userId: string, events: HubEvent[], timeoutMs = 3_000): Promise<number> {
  const url = process.env.HUB_URL?.replace(/\/+$/, '')
  const secret = process.env.HUB_SECRET ?? ''
  if (!events.length || !url || secret.length < 32) return 0
  let sent = 0
  for (const event of events) {
    const path = '/api/events'
    const body = JSON.stringify({ userId, event })
    try {
      const res = await fetch(url + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [APP_HEADER]: 'journal', [SIGNATURE_HEADER]: signRequest(secret, 'POST', path, body) },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.status === 202) break
      if (res.ok) sent++
      else console.error(`Hub hat ein Ereignis abgelehnt (HTTP ${res.status})`)
    } catch {
      console.error('Hub nicht erreichbar')
      break
    }
  }
  return sent
}
