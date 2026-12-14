import { afterEach, describe, expect, it } from 'vitest'
import type { Card } from './store'
import { DEFAULT_SCHEDULER, GRADES, cleanSettings, dueQueue, intervalLabel, isDue, isNew, newSchedule, parseSteps, previewPath, review, schedule, setScheduler } from './srs'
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
  const wait = r.minutes * MIN
  return { card: { ...c, ...r.patch }, now: new Date(now.getTime() + wait), r }
}

describe('schedule (RemNote Anki SM-2)', () => {
  it('sends a new card through the learning steps: forgot restarts, hard waits half a step, good takes the first step, easy graduates', () => {
    const [again, hard, good, easy] = GRADES.map(g => review(card(), g, NOW))
    expect([again.minutes, hard.minutes, good.minutes]).toEqual([1, 720, 1440])
    expect(hard.learning).toBe(true)
    // 12 Std. ab 12 Uhr: genau Mitternacht, also morgen, mit genauem Zeitpunkt
    expect(hard.patch).toMatchObject({ due: addDays(D, 1), dueAt: new Date(NOW.getTime() + 720 * MIN).toISOString() })
    expect(good.patch).toMatchObject({ due: addDays(D, 1), dueAt: null })
    expect(easy.patch).toMatchObject({ interval: 4, state: 2, due: addDays(D, 4) })
    expect(good.patch).toMatchObject({ reps: 1, lapses: 0, state: 1, step: 0 })
  })

  it('walks 1 day, 2 days, then graduates with the last step times the ease (5, 11, ... days as in RemNote)', () => {
    const first = step(card(), 'good', NOW)
    expect(first.r.patch.due).toBe(addDays(D, 1))
    const second = step(first.card, 'good', first.now)
    expect(second.r.patch.due).toBe(addDays(isoDate(first.now), 2))
    const third = step(second.card, 'good', second.now)
    expect(third.r.patch.state).toBe(2)
    expect(third.r.patch.interval).toBe(5)
  })

  it('keeps "hard" on the same step and sends "forgot" back to the start after the forget wait (1 minute)', () => {
    const second = step(step(card(), 'good', NOW).card, 'good', new Date(NOW.getTime() + 86400000))
    const atSecond = second.card
    expect(atSecond.step).toBe(1)
    expect(review(atSecond, 'hard', NOW).minutes).toBe(2 * 1440)
    expect(review(atSecond, 'again', NOW)).toMatchObject({ minutes: 1, patch: { step: -1 } })
  })

  it('multiplies the interval by 1.2 / ease / ease x 1.3 and adjusts the ease, with strictly growing buttons', () => {
    const c = card({ state: 2, interval: 10, reps: 5, ease: 2.3, due: D })
    const [, hard, good, easy] = GRADES.map(g => review(c, g, NOW))
    expect(hard.patch.interval).toBeGreaterThanOrEqual(11)
    expect(hard.patch.interval).toBeLessThanOrEqual(13)
    expect(good.patch.interval).toBeGreaterThanOrEqual(22)
    expect(good.patch.interval).toBeLessThanOrEqual(24)
    expect(easy.patch.interval).toBeGreaterThanOrEqual(28)
    expect(easy.patch.interval).toBeLessThanOrEqual(32)
    expect([hard.patch.ease, good.patch.ease, easy.patch.ease].map(e => Math.round(e * 100))).toEqual([215, 230, 245])
    expect(hard.patch.interval).toBeLessThan(good.patch.interval)
    expect(good.patch.interval).toBeLessThan(easy.patch.interval)
  })

  it('counts part of the delay when a card is reviewed late (25 % hard, 50 % good, 100 % easy)', () => {
    const c = card({ state: 2, interval: 10, reps: 5, ease: 2.3, due: addDays(D, -10) })
    const onTime = { ...c, due: D }
    expect(review(c, 'good', NOW).patch.interval).toBeGreaterThan(review(onTime, 'good', NOW).patch.interval + 8)
    expect(review(c, 'easy', NOW).patch.interval).toBeGreaterThan(review(onTime, 'easy', NOW).patch.interval + 10)
  })

  it('on "forgot" cuts the ease by 20 points, counts a lapse, relearns after 1 minute, 1 day and 4 days and then returns at a tenth of the interval', () => {
    const c = card({ state: 2, interval: 30, reps: 6, ease: 2.3, due: D })
    const r = review(c, 'again', NOW)
    expect(r.learning).toBe(true)
    expect(r.minutes).toBe(1)
    expect(r.patch).toMatchObject({ lapses: 1, state: 3, interval: 3, due: D })
    expect(Math.round(r.patch.ease * 100)).toBe(210)
    const s1 = step({ ...c, ...r.patch }, 'good', NOW)
    expect(s1.r.minutes).toBe(1440)
    const s2 = step(s1.card, 'good', s1.now)
    expect(s2.r.minutes).toBe(4 * 1440)
    const back = step(s2.card, 'good', s2.now)
    expect(back.r.patch).toMatchObject({ state: 2, interval: 3 })
  })

  it('never lets the ease drop below 130 %', () => {
    let c = card({ state: 2, interval: 20, reps: 5, ease: 1.35, due: D })
    for (let i = 0; i < 3; i++) c = { ...c, ...schedule({ ...c, state: 2 }, 'again', NOW) }
    expect(c.ease).toBe(1.3)
  })

  it('does not treat a new card as new any more after its first answer', () => {
    const c = { ...card(), ...schedule(card(), 'hard', NOW) }
    expect(isNew(c)).toBe(false)
    expect(isNew(card())).toBe(true)
  })

  it('gives the same result for the same moment, so the button preview matches what is saved', () => {
    const c = card({ state: 2, interval: 40, reps: 5, ease: 2.3, due: D })
    expect(schedule(c, 'good', NOW)).toEqual(schedule(c, 'good', NOW))
    expect(intervalLabel(card(), 'hard', NOW)).toBe('12 Std.')
    expect(intervalLabel(card(), 'good', NOW)).toBe('1 Tag')
    expect(intervalLabel(card({ state: 2, interval: 10, reps: 5, ease: 2.3 }), 'good', NOW)).toMatch(/Tage|Monat/)
  })

  it('still schedules cards from the FSRS and the very first SM-2 versions', () => {
    const old = card({ interval: 10, ease: 2.5, reps: 4, lapses: 0, due: D })
    expect(schedule(old, 'good', NOW).interval).toBeGreaterThan(20)
    const fsrsCard = card({ interval: 10, stability: 11, difficulty: 5, state: 2, reps: 4, due: D })
    expect(schedule(fsrsCard, 'good', NOW).interval).toBeGreaterThan(10)
  })
})

describe('scheduler settings', () => {
  afterEach(() => setScheduler(DEFAULT_SCHEDULER))

  it('reads steps with minutes, hours and days, and rejects anything else', () => {
    expect(parseSteps('1d, 2d')).toEqual([1440, 2880])
    expect(parseSteps('10m,1h30m')).toBeNull()
    expect(parseSteps('12h, 0.5d')).toEqual([720, 720])
    expect(parseSteps('')).toEqual([])
    expect(parseSteps('3 Tage')).toBeNull()
    expect(parseSteps('0m')).toBeNull()
  })

  it('replaces unusable stored values with RemNote defaults and clamps numbers', () => {
    expect(cleanSettings(null)).toEqual(DEFAULT_SCHEDULER)
    expect(cleanSettings({ learningSteps: 'kaputt', startEase: 5, maxInterval: 'x' })).toEqual({ ...DEFAULT_SCHEDULER, startEase: 130 })
  })

  it('uses custom learning steps, easy interval and interval multiplier', () => {
    setScheduler({ ...DEFAULT_SCHEDULER, learningSteps: '10m, 1d', easyInterval: 7 })
    expect(review(card(), 'good', NOW).minutes).toBe(10)
    expect(review(card(), 'easy', NOW).patch.interval).toBe(7)
    const c = card({ state: 2, interval: 10, reps: 5, ease: 2.3, due: D })
    const before = review(c, 'good', NOW).patch.interval
    setScheduler({ ...DEFAULT_SCHEDULER, intervalMultiplier: 200 })
    expect(review(c, 'good', NOW).patch.interval).toBeGreaterThan(before * 1.8)
  })

  it('caps intervals at the maximum and uses the forget wait and lapse multiplier', () => {
    setScheduler({ ...DEFAULT_SCHEDULER, maxInterval: 20, forgetMinutes: 5, lapseMultiplier: 50 })
    const c = card({ state: 2, interval: 30, reps: 5, ease: 2.3, due: D })
    expect(review(c, 'good', NOW).patch.interval).toBe(20)
    const lapse = review(c, 'again', NOW)
    expect(lapse.minutes).toBe(5)
    expect(lapse.patch.interval).toBe(15)
  })

  it('previews the path of a new card with the current settings', () => {
    expect(previewPath(['good', 'good', 'good', 'good']).map(x => x.label)).toEqual(['1 Tag', '2 Tage', '5 Tage', '11 Tage'])
    setScheduler({ ...DEFAULT_SCHEDULER, learningSteps: '' })
    expect(previewPath(['good']).map(x => x.label)).toEqual(['1 Tag'])
  })
})

describe('forgetting a new card', () => {
  it('shows it again after 1 minute, then restarts the learning steps at 1 day', () => {
    const a = step(card(), 'again', NOW)
    expect(a.r.minutes).toBe(1)
    expect(a.r.learning).toBe(true)
    const b = step(a.card, 'good', a.now)
    expect(b.r.minutes).toBe(1440)
  })
})

describe('dueQueue', () => {
  it('puts the oldest due cards first, then new ones up to the limit, and skips future cards', () => {
    const learned = { state: 2, reps: 2, interval: 5 }
    const cards = [
      card({ id: 'future', ...learned, due: '2026-06-15' }),
      card({ id: 'new1' }), card({ id: 'new2' }), card({ id: 'new3' }),
      card({ id: 'late', ...learned, due: '2026-06-08' }),
      card({ id: 'today', ...learned, due: D }),
    ]
    expect(dueQueue(cards, D, 2).map(c => c.id)).toEqual(['late', 'today', 'new1', 'new2'])
  })
})

describe('waits under a day', () => {
  const card = (): Card => ({ id: 'c', deckId: 'd', front: '', back: '', createdAt: '', ...newSchedule('2026-01-01') })
  const at = (h: number) => new Date(2026, 0, 1, h, 0)
  const plus = (d: Date, hours: number) => new Date(d.getTime() + hours * 3600000)

  it('keeps a new card rated "hard" (12 hours) away until its exact time', () => {
    const now = at(8)
    const r = review(card(), 'hard', now)
    expect(r.minutes).toBe(720)
    const next = { ...card(), ...r.patch }
    expect(next.due).toBe('2026-01-01')
    expect(isDue(next, '2026-01-01', plus(now, 11))).toBe(false)
    expect(isDue(next, '2026-01-01', plus(now, 12))).toBe(true)
    expect(dueQueue([next], '2026-01-01', 20, plus(now, 1))).toHaveLength(0)
  })

  it('moves the date to the next day when the wait crosses midnight', () => {
    const now = at(20)
    const next = { ...card(), ...review(card(), 'hard', now).patch }
    expect(next.due).toBe('2026-01-02')
    expect(next.dueAt).toBe(plus(now, 12).toISOString())
    expect(isDue(next, '2026-01-02', at(23))).toBe(false)
    expect(isDue(next, '2026-01-02', plus(now, 12))).toBe(true)
    // Am Tag danach ist sie sowieso fällig
    expect(isDue(next, '2026-01-03', at(0))).toBe(true)
  })

  it('brings a forgotten card back after 1 minute and clears the exact time once the wait is a day or more', () => {
    const now = at(8)
    const forgot = { ...card(), ...review(card(), 'again', now).patch }
    expect(isDue(forgot, '2026-01-01', plus(now, 1 / 60))).toBe(true)
    const good = review(forgot, 'good', plus(now, 1)).patch
    expect(good.dueAt).toBeNull()
    expect(good.due).toBe('2026-01-02')
  })
})
