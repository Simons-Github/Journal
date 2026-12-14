import type { Card } from './store'
import { addDays, isoDate, parseDate, today } from './utils'
import { t as tr } from './i18n'

/**
 * Wiederholungsplanung für Karteikarten nach dem Anki-SM-2-Planer von RemNote (dessen Standard-Scheduler),
 * dokumentiert unter help.remnote.com/en/articles/6026144.
 *
 * Lernphase: neue Karten durchlaufen feste Schritte (Einstellung „Lernschritte“). „Nochmal“ springt zurück zum ersten Schritt,
 * „Schwer“ wiederholt den aktuellen Schritt (bei einer ganz neuen Karte die Hälfte des ersten), „Gut“ geht zum nächsten
 * Schritt, nach dem letzten beginnt die exponentielle Phase mit Schrittlänge × Ease, „Einfach“ springt sofort dorthin
 * (Einstellung „Leicht-Intervall“). Exponentielle Phase: neues Intervall = Intervall × Faktor (Schwer 1,2, Gut Ease, Einfach Ease × 1,3),
 * dazu ein Teil der Verspätung (25 / 50 / 100 %) und leichtes Rauschen. Der Ease startet bei 230 %, sinkt bei
 * „Nochmal“ um 20 und bei „Schwer“ um 15 Punkte, steigt bei „Einfach“ um 15 und bleibt über 130 %. Vergessene Karten
 * durchlaufen die Wiederholungsschritte, ihr Intervall ist danach ein Zehntel des alten.
 * Alle Zahlen sind die Standardwerte aus RemNotes Einstellungen (Schedulers → Global Default Scheduler) und stehen unten.
 *
 * Schritte unter einem Tag setzen einen genauen Zeitpunkt (`dueAt`), längere nur das Fälligkeitsdatum. In derselben
 * Sitzung kommt eine Karte nur wieder, wenn sie in höchstens LEARN_AHEAD Minuten dran ist (wie Ankis „Learn ahead limit“).
 */
export type Grade = 'again' | 'hard' | 'good' | 'easy'
export const GRADES: Grade[] = ['again', 'hard', 'good', 'easy']

const DAY = 1440
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/**
 * Einstellbare Werte des Planers, wie in RemNote unter Einstellungen → Schedulers. Die Schritte stehen als Text
 * („1d, 2d“, erlaubt sind m, h und d), alle Prozentwerte als ganze Zahlen. Gilt pro Gerät (localStorage).
 */
export interface SchedulerSettings {
  /** Schritte der Lernphase für neue Karten */
  learningSteps: string
  /** Intervall in Tagen nach „Leicht“ in der Lern- oder Wiederlernphase */
  easyInterval: number
  startEase: number
  easyBonus: number
  intervalMultiplier: number
  overdueHard: number
  overdueGood: number
  overdueEasy: number
  maxInterval: number
  /** Minuten, bis eine vergessene Karte wieder auftaucht */
  forgetMinutes: number
  /** Schritte der Wiederlernphase nach dem Vergessen */
  relearningSteps: string
  /** Anteil des alten Intervalls, mit dem eine vergessene Karte zurückkommt */
  lapseMultiplier: number
}

/** RemNotes Standardwerte */
export const DEFAULT_SCHEDULER: SchedulerSettings = {
  learningSteps: '1d, 2d', easyInterval: 4, startEase: 230, easyBonus: 130, intervalMultiplier: 100,
  overdueHard: 25, overdueGood: 50, overdueEasy: 100, maxInterval: 1825, forgetMinutes: 1, relearningSteps: '1d, 4d', lapseMultiplier: 10,
}

/** Erlaubter Bereich je Zahlenfeld (min, max) */
export const SCHEDULER_LIMITS: Record<Exclude<keyof SchedulerSettings, 'learningSteps' | 'relearningSteps'>, [number, number]> = {
  easyInterval: [1, 365], startEase: [130, 500], easyBonus: [100, 300], intervalMultiplier: [10, 300],
  overdueHard: [0, 100], overdueGood: [0, 100], overdueEasy: [0, 100], maxInterval: [1, 36500], forgetMinutes: [1, 1440], lapseMultiplier: [0, 100],
}

const UNIT: Record<string, number> = { m: 1, h: 60, d: DAY }

/** „1d, 12h, 30m“ in Minuten; null, wenn etwas nicht lesbar ist. Leere Eingabe heißt: keine Schritte. */
export function parseSteps(text: string): number[] | null {
  const parts = text.split(',').map(x => x.trim()).filter(Boolean)
  const out: number[] = []
  for (const part of parts) {
    const m = /^(\d+(?:[.,]\d+)?)\s*([mhd])$/i.exec(part)
    if (!m) return null
    const minutes = Math.round(parseFloat(m[1].replace(',', '.')) * UNIT[m[2].toLowerCase()])
    if (minutes < 1) return null
    out.push(minutes)
  }
  return out
}

const STORAGE_KEY = '12wm-scheduler'
const num = (v: unknown, key: keyof typeof SCHEDULER_LIMITS) => {
  const [lo, hi] = SCHEDULER_LIMITS[key]
  return typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), lo, hi) : DEFAULT_SCHEDULER[key]
}
/** Unbrauchbare Werte (z. B. aus einem alten Speicherstand) durch Standardwerte ersetzen */
export function cleanSettings(raw: unknown): SchedulerSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const steps = (v: unknown, d: string) => (typeof v === 'string' && parseSteps(v) !== null ? v : d)
  return {
    learningSteps: steps(r.learningSteps, DEFAULT_SCHEDULER.learningSteps), relearningSteps: steps(r.relearningSteps, DEFAULT_SCHEDULER.relearningSteps),
    easyInterval: num(r.easyInterval, 'easyInterval'), startEase: num(r.startEase, 'startEase'), easyBonus: num(r.easyBonus, 'easyBonus'),
    intervalMultiplier: num(r.intervalMultiplier, 'intervalMultiplier'), overdueHard: num(r.overdueHard, 'overdueHard'),
    overdueGood: num(r.overdueGood, 'overdueGood'), overdueEasy: num(r.overdueEasy, 'overdueEasy'), maxInterval: num(r.maxInterval, 'maxInterval'),
    forgetMinutes: num(r.forgetMinutes, 'forgetMinutes'), lapseMultiplier: num(r.lapseMultiplier, 'lapseMultiplier'),
  }
}

let settings: SchedulerSettings = (() => {
  try { return cleanSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')) } catch { return DEFAULT_SCHEDULER }
})()
const listeners = new Set<() => void>()
export const getScheduler = () => settings
export function setScheduler(next: SchedulerSettings) {
  settings = cleanSettings(next)
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch { /* ignore */ }
  listeners.forEach(l => l())
}
export const subscribeScheduler = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** Aus den Einstellungen abgeleitete Zahlen, die der Planer direkt braucht */
function config() {
  const s = settings
  const learning = parseSteps(s.learningSteps) ?? []
  return {
    learning: learning.length ? learning : [DAY],
    // Nach dem Vergessen: erst die Minuten, dann die Schritte der Wiederlernphase
    relearning: [s.forgetMinutes, ...(parseSteps(s.relearningSteps) ?? [])],
    easyInterval: s.easyInterval, startEase: s.startEase / 100, easyBonus: s.easyBonus / 100, multiplier: s.intervalMultiplier / 100,
    overdue: { hard: s.overdueHard / 100, good: s.overdueGood / 100, easy: s.overdueEasy / 100 },
    maxInterval: s.maxInterval, lapse: s.lapseMultiplier / 100,
  }
}

export const MIN_EASE = 1.3
const EASE_DELTA: Record<Grade, number> = { again: -0.2, hard: -0.15, good: 0, easy: 0.15 }
const HARD_FACTOR = 1.2
/** Zustände wie bisher gespeichert: 0 neu, 1 Lernphase, 2 Wiederholung, 3 Wiederholungsphase nach Vergessen */
const LEARNING = 1, REVIEW = 2, RELEARNING = 3

/** Planungsfelder einer neuen Karte; mcp/ops.ts legt neue Karten mit denselben Werten an */
export const newSchedule = (date = today()) => ({ due: date, interval: 0, reps: 0, lapses: 0 })

type Sched = Pick<Card, 'due' | 'dueAt' | 'interval' | 'reps' | 'lapses' | 'stability' | 'difficulty' | 'state' | 'step' | 'lastReview' | 'ease'>
type Patch = Required<Pick<Card, 'due' | 'dueAt' | 'interval' | 'reps' | 'lapses' | 'state' | 'step' | 'lastReview' | 'ease'>>

const daysBetween = (a: string, b: string) => Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / 86400000)

/** Ease einer Karte; Karten der FSRS-Zeit haben keinen, er wird dann aus der Schwierigkeit (1–10) abgeleitet */
function easeOf(c: Sched) {
  if (c.ease !== undefined) return Math.max(MIN_EASE, c.ease)
  if (c.difficulty !== undefined) return clamp(3 - ((c.difficulty - 1) / 9) * 1.7, MIN_EASE, 3)
  return config().startEase
}

/** Gleiche Eingabe, gleiches Rauschen: Vorschau auf dem Knopf und gespeichertes Ergebnis stimmen überein */
function noise(seed: number) {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16
  return (x >>> 0) / 4294967296
}
/** Intervalle ab 3 Tagen um bis zu ±5 % streuen, damit gemeinsam gelernte Karten nicht für immer zusammenkleben */
const fuzz = (days: number, seed: number) => (days < 3 ? days : days * (0.95 + noise(seed) * 0.1))
const whole = (days: number) => clamp(Math.round(days), 1, settings.maxInterval)

type Outcome = { state: number; step: number; interval: number; ease: number; wait: number; lapse: boolean }

/** Nächster Zustand; `wait` ist die Wartezeit bis zur nächsten Wiederholung in Minuten */
function advance(c: Sched, g: Grade, now: Date): Outcome {
  const cfg = config()
  const ease = easeOf(c)
  const seed = now.getTime() / 60000 + c.reps * 7919
  const state = isNew(c) ? LEARNING : (c.state ?? (c.reps > 0 ? REVIEW : LEARNING))
  const graduate = (interval: number): Outcome => ({ state: REVIEW, step: 0, interval, ease, wait: interval * DAY, lapse: false })

  if (state === LEARNING || state === RELEARNING) {
    const relearning = state === RELEARNING
    const steps = relearning ? cfg.relearning : cfg.learning
    // Schritt -1: eine ganz neue Karte, die noch keinen Schritt erreicht hat
    const at = isNew(c) ? -1 : clamp(c.step ?? 0, -1, steps.length - 1)
    const stay = (step: number, wait: number): Outcome => ({ state, step, interval: c.interval, ease, wait, lapse: false })
    if (g === 'easy') return graduate(Math.min(cfg.easyInterval, settings.maxInterval))
    // „Nochmal“: nach der Wartezeit bei Vergessen (Minuten) von vorn; in der Wiederlernphase ist das ihr erster Schritt
    if (g === 'again') return relearning ? stay(0, steps[0]) : stay(-1, cfg.relearning[0])
    if (g === 'hard') return at < 0 ? stay(-1, steps[0] / 2) : stay(at, steps[at])
    if (at + 1 < steps.length) return stay(at + 1, steps[at + 1])
    // Letzter Schritt geschafft: nach dem Vergessen gilt das schon verkleinerte Intervall, sonst Schritt × Ease
    return graduate(relearning ? Math.max(1, c.interval) : whole(fuzz((steps[Math.max(at, 0)] / DAY) * ease * cfg.multiplier, seed)))
  }

  if (g === 'again') {
    const interval = whole(c.interval * cfg.lapse)
    return { state: RELEARNING, step: 0, interval, ease: Math.max(MIN_EASE, ease + EASE_DELTA.again), wait: cfg.relearning[0], lapse: true }
  }
  const late = Math.max(0, daysBetween(isoDate(now), c.due))
  const grow = (factor: number, bonus: number) => fuzz((Math.max(1, c.interval) + late * bonus) * factor * cfg.multiplier, seed)
  // Schwer < Gut < Einfach, jeweils mindestens einen Tag Abstand, damit die Knöpfe nie dasselbe versprechen
  const hard = whole(grow(HARD_FACTOR, cfg.overdue.hard))
  const good = Math.max(whole(grow(ease, cfg.overdue.good)), hard + 1)
  const easy = Math.max(whole(grow(ease * cfg.easyBonus, cfg.overdue.easy)), good + 1)
  const interval = Math.min({ hard, good, easy }[g], settings.maxInterval)
  return { state: REVIEW, step: 0, interval, ease: Math.max(MIN_EASE, ease + EASE_DELTA[g]), wait: interval * DAY, lapse: false }
}

/**
 * Bewertung auswerten: neue Planung (zum Speichern), ob die Karte in dieser Sitzung wiederkommt (Wartezeit unter
 * einem Tag) und wie viele Minuten es dauert. `now` bitte pro angezeigter Karte festhalten, damit die Vorschau auf den
 * Knöpfen und das Ergebnis dasselbe liefern.
 */
export function review(card: Sched, grade: Grade, now = new Date()): { patch: Patch; learning: boolean; minutes: number } {
  const o = advance(card, grade, now)
  const sameDay = o.wait < DAY
  // Unter einem Tag: genauer Zeitpunkt; das Datum ist dessen Tag (Schwer um 20 Uhr → morgen 8 Uhr)
  const at = sameDay ? new Date(now.getTime() + Math.round(o.wait) * 60000) : null
  return {
    patch: {
      due: at ? isoDate(at) : addDays(isoDate(now), Math.round(o.wait / DAY)), dueAt: at ? at.toISOString() : null, interval: o.interval,
      reps: card.reps + 1, lapses: card.lapses + (o.lapse ? 1 : 0), state: o.state, step: o.step, lastReview: now.toISOString(), ease: o.ease,
    },
    learning: sameDay,
    minutes: Math.round(o.wait),
  }
}

export const schedule = (card: Sched, grade: Grade, now = new Date()): Patch => review(card, grade, now).patch

/** Minuten, die eine Karte in der laufenden Sitzung vorgezogen werden darf (Ankis Standard) */
export const LEARN_AHEAD = 20

/** Fällig am Tag `date`; Karten mit genauem Zeitpunkt (Lernschritte unter einem Tag) erst ab diesem Zeitpunkt */
export const isDue = (c: Pick<Card, 'due' | 'dueAt'>, date = today(), now = new Date()) =>
  c.due < date || (c.due === date && (!c.dueAt || Date.parse(c.dueAt) <= now.getTime()))
export const isNew = (c: Pick<Card, 'reps' | 'lapses'>) => c.reps === 0 && c.lapses === 0

/** Beschriftung unter dem Bewertungsknopf, z. B. „10 Min.“ oder „3 Tage“ */
export function intervalLabel(card: Sched, grade: Grade, now = new Date()): string {
  const { learning, minutes, patch } = review(card, grade, now)
  if (learning) return minutes < 60 ? tr('{n} Min.', { n: Math.max(1, minutes) }) : tr('{n} Std.', { n: Math.round(minutes / 60) })
  const n = daysBetween(patch.due, isoDate(now))
  if (n < 30) return n === 1 ? tr('1 Tag') : tr('{n} Tage', { n })
  if (n < 365) return Math.round(n / 30) === 1 ? tr('1 Monat') : tr('{n} Monate', { n: Math.round(n / 30) })
  return tr('{n} Jahre', { n: Math.round((n / 365) * 10) / 10 })
}

/**
 * Wie sich eine neue Karte entwickelt, wenn man der Reihe nach diese Bewertungen gibt: je Schritt der Knopf und die
 * Wartezeit danach (für die Vorschau in den Einstellungen). Rechnet mit `at` als Startzeit, ohne etwas zu speichern.
 */
export function previewPath(grades: Grade[], at = new Date(2026, 0, 1, 12, 0)): { grade: Grade; label: string }[] {
  let card = { ...newSchedule(isoDate(at)) } as Card, now = at
  return grades.map(grade => {
    const label = intervalLabel(card, grade, now)
    const r = review(card, grade, now)
    card = { ...card, ...r.patch }
    now = new Date(now.getTime() + r.minutes * 60000)
    return { grade, label }
  })
}

/** Heute zu lernende Karten: fällige zuerst (älteste zuerst), danach höchstens `newLimit` neue */
export function dueQueue(cards: Card[], date = today(), newLimit = 20, now = new Date()): Card[] {
  const due = cards.filter(c => !isNew(c) && isDue(c, date, now)).sort((a, b) => a.due.localeCompare(b.due) || (a.dueAt ?? '').localeCompare(b.dueAt ?? ''))
  const fresh = cards.filter(c => isNew(c) && isDue(c, date, now)).slice(0, newLimit)
  return [...due, ...fresh]
}
