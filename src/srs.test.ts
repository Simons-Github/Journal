import { describe, expect, it } from 'vitest'
import type { Card } from './store'
import { dueQueue, isNew, newSchedule, schedule } from './srs'

const D = '2026-06-10'
const card = (p: Partial<Card> = {}): Card => ({ id: 'c', deckId: 'd', front: 'f', back: 'b', createdAt: 'x', ...newSchedule(D), ...p })

describe('schedule', () => {
  it('starts new cards at one day (three when easy) and counts the repetition', () => {
    expect(schedule(card(), 'good', D)).toMatchObject({ due: '2026-06-11', interval: 1, reps: 1, ease: 2.5 })
    expect(schedule(card(), 'easy', D)).toMatchObject({ due: '2026-06-13', interval: 3, reps: 1, ease: 2.65 })
  })

  it('grows the interval with the ease factor', () => {
    const c = card({ interval: 10, ease: 2.5, reps: 4, due: D })
    expect(schedule(c, 'good', D).interval).toBe(25)
    expect(schedule(c, 'hard', D)).toMatchObject({ interval: 12, ease: 2.35 })
    expect(schedule(c, 'easy', D).interval).toBe(33)
  })

  it('always moves forward, even for tiny intervals', () => {
    const c = card({ interval: 1, ease: 1.3, reps: 3 })
    expect(schedule(c, 'hard', D).interval).toBe(2)
    expect(schedule(c, 'good', D).interval).toBe(2)
    expect(schedule(c, 'easy', D).interval).toBe(3)
  })

  it('resets on "again", counts a lapse only for learned cards and never drops below the minimum ease', () => {
    const learned = schedule(card({ interval: 20, ease: 1.4, reps: 5 }), 'again', D)
    expect(learned).toEqual({ due: D, interval: 0, ease: 1.3, reps: 0, lapses: 1 })
    expect(schedule(card(), 'again', D).lapses).toBe(0)
  })
})

describe('dueQueue', () => {
  it('puts the oldest due cards first, then new ones up to the limit, and skips future cards', () => {
    const cards = [
      card({ id: 'future', reps: 2, interval: 5, due: '2026-06-15' }),
      card({ id: 'new1' }), card({ id: 'new2' }), card({ id: 'new3' }),
      card({ id: 'late', reps: 2, interval: 5, due: '2026-06-08' }),
      card({ id: 'today', reps: 2, interval: 5, due: D }),
    ]
    expect(dueQueue(cards, D, 2).map(c => c.id)).toEqual(['late', 'today', 'new1', 'new2'])
  })

  it('treats a card that lapsed as learned, not new', () => {
    expect(isNew(card({ lapses: 1 }))).toBe(false)
    expect(isNew(card())).toBe(true)
  })
})
