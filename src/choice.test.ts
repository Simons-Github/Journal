import { describe, expect, it } from 'vitest'
import { checkChoices, cleanChoices, isComplete, shuffledOrder } from './choice'

const choices = (...flags: boolean[]) => flags.map((correct, i) => ({ text: `Antwort ${i + 1}`, correct }))

describe('checking a multiple choice answer', () => {
  it('needs exactly the correct set, with one or several correct answers', () => {
    expect(checkChoices(choices(true, false), new Set([0])).correct).toBe(true)
    expect(checkChoices(choices(true, true, false), new Set([0, 1])).correct).toBe(true)
    expect(checkChoices(choices(true, true, false), new Set([0])).correct).toBe(false)
    expect(checkChoices(choices(true, false), new Set([0, 1])).correct).toBe(false)
  })

  it('accepts "nothing" as the right answer when no option is correct', () => {
    expect(checkChoices(choices(false, false), new Set()).correct).toBe(true)
    expect(checkChoices(choices(false, false), new Set([1]))).toEqual({ correct: false, verdicts: ['ok', 'wrong'] })
  })

  it('says per option what happened', () => {
    expect(checkChoices(choices(true, true, false, false), new Set([0, 2])).verdicts).toEqual(['hit', 'missed', 'wrong', 'ok'])
  })
})

describe('editing a multiple choice card', () => {
  it('drops empty rows and needs a question and two options, but no explanation', () => {
    expect(cleanChoices([{ text: ' a ', correct: true }, { text: '  ', correct: true }])).toEqual([{ text: 'a', correct: true }])
    expect(isComplete({ front: 'F?', back: '', choices: choices(false, false) })).toBe(true)
    expect(isComplete({ front: 'F?', back: '', choices: choices(true) })).toBe(false)
    expect(isComplete({ front: 'F?', back: '' })).toBe(false)
  })

  it('shuffles without losing or repeating a position', () => {
    expect([...shuffledOrder(6)].sort()).toEqual([0, 1, 2, 3, 4, 5])
    expect(shuffledOrder(3, () => 0)).toEqual([1, 2, 0])
  })
})
