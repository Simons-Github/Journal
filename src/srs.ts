import { Rating, State, createEmptyCard, fsrs, type Card as FsrsCard } from 'ts-fsrs'
import type { Card } from './store'
import { addDays, isoDate, parseDate, today } from './utils'
import { t as tr } from './i18n'

/**
 * Wiederholungsplanung für Karteikarten mit FSRS (Free Spaced Repetition Scheduler, Version 6), derselben
 * Familie von Algorithmen wie in Anki und RemNote. Statt eines festen Faktors schätzt FSRS pro Karte
 * Stabilität (wie lange das Wissen hält) und Schwierigkeit und plant die nächste Wiederholung so, dass du
 * sie mit etwa `REQUEST_RETENTION` Wahrscheinlichkeit noch weißt. Umgesetzt mit der Bibliothek ts-fsrs (MIT).
 * Wie in Anki durchlaufen neue Karten Lernschritte (1 und 10 Minuten) und vergessene Karten einen Wiederholungsschritt
 * (10 Minuten); erst danach gelten Intervalle in Tagen. In der Sitzung kommen solche Karten nach ein paar anderen
 * Karten wieder, auch wenn die Minuten noch nicht ganz um sind. Beendest du die Sitzung früher, bleiben sie heute fällig.
 */
export type Grade = 'again' | 'hard' | 'good' | 'easy'
export const GRADES: Grade[] = ['again', 'hard', 'good', 'easy']
const RATING: Record<Grade, Rating.Again | Rating.Hard | Rating.Good | Rating.Easy> = {
  again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy,
}

/** Ziel-Behaltensquote wie in Anki (90 %): höher heißt häufiger wiederholen */
export const REQUEST_RETENTION = 0.9
const scheduler = fsrs({ request_retention: REQUEST_RETENTION, enable_short_term: true, learning_steps: ['1m', '10m'], relearning_steps: ['10m'], enable_fuzz: true, maximum_interval: 36500 })

/** Planungsfelder einer neuen Karte; mcp/ops.ts legt neue Karten mit denselben Werten an */
export const newSchedule = (date = today()) => ({ due: date, interval: 0, reps: 0, lapses: 0 })

type Sched = Pick<Card, 'due' | 'interval' | 'reps' | 'lapses' | 'stability' | 'difficulty' | 'state' | 'step' | 'lastReview' | 'ease'>

/** Karte ins Format der Bibliothek übersetzen. Karten ohne FSRS-Werte (frühere Planung mit Ease-Faktor) werden daraus abgeleitet. */
function toFsrs(c: Sched, now: Date): FsrsCard {
  if (isNew(c)) return createEmptyCard(now)
  const legacy = c.stability === undefined
  // Alte Karten: Intervall als Stabilität, Ease 2,5 entspricht mittlerer Schwierigkeit 5
  const difficulty = c.difficulty ?? Math.min(10, Math.max(1, 5 + (2.5 - (c.ease ?? 2.5)) * 4))
  return {
    due: parseDate(c.due), stability: c.stability ?? Math.max(1, c.interval), difficulty,
    elapsed_days: 0, scheduled_days: c.interval, learning_steps: c.step ?? 0, reps: c.reps, lapses: c.lapses,
    state: c.state ?? (legacy || c.reps > 0 ? State.Review : State.New),
    last_review: c.lastReview ? new Date(c.lastReview) : parseDate(addDays(c.due, -c.interval)),
  }
}

type Patch = Required<Pick<Card, 'due' | 'interval' | 'reps' | 'lapses' | 'stability' | 'difficulty' | 'state' | 'step' | 'lastReview'>>

/**
 * Bewertung auswerten: neue Planung (zum Speichern) und wann die Karte wieder dran ist.
 * `now` bitte pro angezeigter Karte festhalten, damit die Vorschau auf den Knöpfen und das Ergebnis dasselbe
 * Intervall liefern (FSRS streut lange Intervalle leicht).
 */
export function review(card: Sched, grade: Grade, now = new Date()): { patch: Patch; learning: boolean; minutes: number } {
  const r = scheduler.next(toFsrs(card, now), now, RATING[grade]).card
  return {
    patch: {
      due: isoDate(r.due), interval: r.scheduled_days, reps: r.reps, lapses: r.lapses, stability: r.stability,
      difficulty: r.difficulty, state: r.state, step: r.learning_steps, lastReview: now.toISOString(),
    },
    learning: r.state === State.Learning || r.state === State.Relearning,
    minutes: Math.max(0, Math.round((r.due.getTime() - now.getTime()) / 60000)),
  }
}

export const schedule = (card: Sched, grade: Grade, now = new Date()): Patch => review(card, grade, now).patch

export const isDue = (c: Pick<Card, 'due'>, date = today()) => c.due <= date
export const isNew = (c: Pick<Card, 'reps' | 'lapses' | 'stability'>) => c.reps === 0 && c.lapses === 0 && c.stability === undefined

/** Beschriftung unter dem Bewertungsknopf, z. B. „10 Min.“ oder „3 Tage“ */
export function intervalLabel(card: Sched, grade: Grade, now = new Date()): string {
  const { patch, learning, minutes } = review(card, grade, now)
  if (learning || minutes < 60 * 12) return tr('{n} Min.', { n: Math.max(1, minutes) })
  const n = patch.interval
  if (n < 30) return n === 1 ? tr('1 Tag') : tr('{n} Tage', { n })
  if (n < 365) return Math.round(n / 30) === 1 ? tr('1 Monat') : tr('{n} Monate', { n: Math.round(n / 30) })
  return tr('{n} Jahre', { n: Math.round((n / 365) * 10) / 10 })
}

/** Heute zu lernende Karten: fällige zuerst (älteste zuerst), danach höchstens `newLimit` neue */
export function dueQueue(cards: Card[], date = today(), newLimit = 20): Card[] {
  const due = cards.filter(c => !isNew(c) && isDue(c, date)).sort((a, b) => a.due.localeCompare(b.due))
  const fresh = cards.filter(c => isNew(c) && isDue(c, date)).slice(0, newLimit)
  return [...due, ...fresh]
}
