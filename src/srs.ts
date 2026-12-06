import type { Card } from './store'
import { addDays, today } from './utils'
import { t as tr } from './i18n'

/**
 * Wiederholungsplanung für Karteikarten: vereinfachtes SM-2 (wie Anki, nur auf Tagesbasis).
 * Reine Funktionen ohne Zugriff auf den Store, damit sie sich testen lassen.
 */
export type Grade = 'again' | 'hard' | 'good' | 'easy'
export const GRADES: Grade[] = ['again', 'hard', 'good', 'easy']

export const START_EASE = 2.5
export const MIN_EASE = 1.3

/** Planungsfelder einer neuen Karte; am selben Ort definiert wie die Regeln, damit MCP (mcp/ops.ts) dieselben Werte nutzt */
export const newSchedule = (date = today()) => ({ due: date, interval: 0, ease: START_EASE, reps: 0, lapses: 0 })

type Sched = Pick<Card, 'due' | 'interval' | 'ease' | 'reps' | 'lapses'>

/** Neue Planung nach einer Bewertung. „Nochmal“ bleibt heute fällig und kommt in der Sitzung gleich wieder. */
export function schedule(card: Sched, grade: Grade, date = today()): Sched {
  const { interval, ease, reps, lapses } = card
  if (grade === 'again') {
    return { due: date, interval: 0, ease: Math.max(MIN_EASE, ease - 0.2), reps: 0, lapses: reps > 0 ? lapses + 1 : lapses }
  }
  let next: number
  if (reps === 0) next = grade === 'easy' ? 3 : 1
  else if (reps === 1) next = grade === 'hard' ? 2 : grade === 'good' ? 3 : 5
  else if (grade === 'hard') next = Math.max(interval + 1, Math.round(interval * 1.2))
  else if (grade === 'good') next = Math.max(interval + 1, Math.round(interval * ease))
  else next = Math.max(interval + 2, Math.round(interval * ease * 1.3))
  const delta = grade === 'hard' ? -0.15 : grade === 'easy' ? 0.15 : 0
  return { due: addDays(date, next), interval: next, ease: Math.max(MIN_EASE, ease + delta), reps: reps + 1, lapses }
}

export const isDue = (c: Pick<Card, 'due'>, date = today()) => c.due <= date
export const isNew = (c: Pick<Card, 'reps' | 'lapses' | 'interval'>) => c.reps === 0 && c.lapses === 0 && c.interval === 0

/** Beschriftung unter dem Bewertungsknopf, z. B. „3 Tage“ */
export function intervalLabel(card: Sched, grade: Grade): string {
  if (grade === 'again') return tr('Gleich')
  const n = schedule(card, grade).interval
  if (n < 30) return n === 1 ? tr('1 Tag') : tr('{n} Tage', { n })
  if (n < 365) return tr('{n} Monate', { n: Math.round(n / 30) })
  return tr('{n} Jahre', { n: Math.round((n / 365) * 10) / 10 })
}

/** Heute zu lernende Karten: fällige zuerst (älteste zuerst), danach höchstens `newLimit` neue */
export function dueQueue(cards: Card[], date = today(), newLimit = 20): Card[] {
  const due = cards.filter(c => !isNew(c) && isDue(c, date)).sort((a, b) => a.due.localeCompare(b.due))
  const fresh = cards.filter(c => isNew(c) && isDue(c, date)).slice(0, newLimit)
  return [...due, ...fresh]
}
