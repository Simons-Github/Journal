import { describe, expect, it } from 'vitest'
import type { Card } from './store'
import { GRADES, dueQueue, intervalLabel, isNew, newSchedule, review, schedule } from './srs'
import { addDays, isoDate } from './utils'

const NOW = new Date(2026, 5, 10, 12, 0)
const D = isoDate(NOW)
const card = (p: Partial<Card> = {}): Card => ({ id: 'c', deckId: 'd', front: 'f', back: 'b', createdAt: 'x', ...newSchedule(D), ...p })
const later = (days: number) => new Date(NOW.getTime() + days * 86400000)

type G = 'again' | 'hard' | 'good' | 'easy'
const MIN = 60000

/** Bewertet die Karte und springt zum nächsten Fälligkeitszeitpunkt (Minuten in den Lernschritten, sonst Tage) */
function step(c: Card, g: G, now: Date) {
  const r = review(c, g, now)
  const wait = r.learning ? r.minutes * MIN : r.patch.interval * 86400000
  return { card: { ...c, ...r.patch }, now: new Date(now.getTime() + wait), r }
}

/** Karte, die alle Lernschritte hinter sich hat und gerade wieder fällig ist */
function learned(grades: G[] = ['good', 'good', 'good', 'good']) {
  let c = card(), now = NOW
  for (const g of grades) ({ card: c, now } = step(c, g, now))
  return { card: c, now }
}

describe('schedule (FSRS with learning steps)', () => {
  it('sends a new card through minute-long learning steps like Anki, and only "easy" skips them', () => {
    const [again, hard, good, easy] = GRADES.map(g => review(card(), g, NOW))
    expect([again.minutes, hard.minutes, good.minutes]).toEqual([1, 6, 10])
    expect([again.learning, hard.learning, good.learning, easy.learning]).toEqual([true, true, true, false])
    expect(again.patch.due).toBe(D)
    expect(hard.patch.due).toBe(D)
    expect(easy.patch.interval).toBeGreaterThanOrEqual(1)
    expect(good.patch).toMatchObject({ reps: 1, lapses: 0 })
    expect(good.patch.stability).toBeGreaterThan(0)
  })

  it('graduates a card to day intervals after the second "good"', () => {
    const first = step(card(), 'good', NOW)
    expect(first.r.learning).toBe(true)
    const second = step(first.card, 'good', first.now)
    expect(second.r.learning).toBe(false)
    expect(second.r.patch.interval).toBeGreaterThanOrEqual(1)
    expect(second.r.patch.due).toBe(addDays(isoDate(first.now), second.r.patch.interval))
  })

  it('lets intervals grow when a card keeps being answered correctly', () => {
    let c = card(), now = NOW
    const intervals: number[] = []
    for (let i = 0; i < 9; i++) {
      const s = step(c, 'good', now)
      c = s.card; now = s.now
      if (!s.r.learning) intervals.push(s.r.patch.interval)
    }
    expect(intervals.length).toBeGreaterThan(5)
    for (let i = 1; i < intervals.length; i++) expect(intervals[i]).toBeGreaterThan(intervals[i - 1])
    expect(intervals.at(-1)).toBeGreaterThan(30)
  })

  it('schedules "hard" sooner than "good" and "good" sooner than "easy" for a learned card, all at least a day out', () => {
    const l = learned()
    const [, hard, good, easy] = GRADES.map(g => review(l.card, g, l.now))
    expect(hard.patch.interval).toBeGreaterThanOrEqual(1)
    expect(hard.patch.interval).toBeLessThan(good.patch.interval)
    expect(good.patch.interval).toBeLessThan(easy.patch.interval)
  })

  it('on "again" sends a learned card to a 10-minute relearning step, counts a lapse and cuts its stability', () => {
    const l = learned()
    const r = review(l.card, 'again', l.now)
    expect(r.learning).toBe(true)
    expect(r.minutes).toBe(10)
    expect(r.patch).toMatchObject({ lapses: 1, due: isoDate(l.now) })
    expect(r.patch.stability).toBeLessThan(l.card.stability!)
  })

  it('does not treat a new card as new any more after its first answer', () => {
    const c = { ...card(), ...schedule(card(), 'again', NOW) }
    expect(c.lapses).toBe(0)
    expect(isNew(c)).toBe(false)
    expect(isNew(card())).toBe(true)
  })

  it('gives the same result for the same moment, so the button preview matches what is saved', () => {
    const l = learned()
    expect(schedule(l.card, 'good', l.now)).toEqual(schedule(l.card, 'good', l.now))
    expect(intervalLabel(card(), 'hard', NOW)).toBe('6 Min.')
    expect(intervalLabel(l.card, 'good', l.now)).toMatch(/Tage|Monat/)
  })

  it('still schedules cards that only have the old interval and ease fields', () => {
    const old = card({ interval: 10, ease: 2.5, reps: 4, lapses: 0, due: D })
    const next = schedule(old, 'good', NOW)
    expect(next.interval).toBeGreaterThan(10)
    expect(next.stability).toBeGreaterThan(10)
  })
})

describe('dueQueue', () => {
  it('puts the oldest due cards first, then new ones up to the limit, and skips future cards', () => {
    const learned = { stability: 5, difficulty: 5, reps: 2, interval: 5 }
    const cards = [
      card({ id: 'future', ...learned, due: '2026-06-15' }),
      card({ id: 'new1' }), card({ id: 'new2' }), card({ id: 'new3' }),
      card({ id: 'late', ...learned, due: '2026-06-08' }),
      card({ id: 'today', ...learned, due: D }),
    ]
    expect(dueQueue(cards, D, 2).map(c => c.id)).toEqual(['late', 'today', 'new1', 'new2'])
  })
})
