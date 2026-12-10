import { describe, expect, it } from 'vitest'
import { OpError } from '../mcp/ops.js'
import { MANIFEST, completeHabit, habitOptions } from './hub.js'

const data = {
  habits: [
    { id: 'h1', name: 'Kalorien tracken', icon: '🍎', kind: 'good' },
    { id: 'h2', name: 'Rauchen', icon: '🚬', kind: 'bad' },
    { id: 'h3', name: 'Alt', icon: '📦', kind: 'good', archived: true },
  ],
  habitLog: { '2026-12-09': ['h1'] },
}

describe('hub adapter', () => {
  it('offers only active good habits', () => {
    expect(habitOptions(data)).toEqual([{ value: 'h1', label: '🍎 Kalorien tracken' }])
  })

  it('ticks a habit once per day without touching other days', () => {
    const { data: next, result } = completeHabit(data, 'h1', '2026-12-10')
    expect(result).toEqual({ habit: 'Kalorien tracken', date: '2026-12-10', already: false })
    expect(next.habitLog).toEqual({ '2026-12-09': ['h1'], '2026-12-10': ['h1'] })
    expect(data.habitLog).toEqual({ '2026-12-09': ['h1'] })
    expect(completeHabit(next, 'h1', '2026-12-10').result.already).toBe(true)
  })

  it('works without a habit log and rejects unknown habits', () => {
    expect(completeHabit({ habits: data.habits }, 'h1', '2026-12-10').data.habitLog).toEqual({ '2026-12-10': ['h1'] })
    expect(() => completeHabit(data, 'nope', '2026-12-10')).toThrow(OpError)
  })

  it('declares the actions it handles', () => {
    expect(MANIFEST.actions.map(a => a.id)).toEqual(['complete_habit', 'create_task'])
  })
})
