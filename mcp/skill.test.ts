import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CARD_LIMITS, addCards } from './ops.js'

// Der Skill nennt die Grenzen selbst, damit ein Agent sie schon beim Entwerfen kennt.
// Diese Tests melden, wenn er und der Server auseinanderlaufen.
const skill = readFileSync(new URL('../skills/journal-cards/SKILL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

type CardInput = Parameters<typeof addCards>[2][number]
const add = (cards: CardInput[]) => addCards({ decks: [{ id: 'd', name: 'Test' }], cards: [] }, 'd', cards)

/** Zweite Spalte der Tabellenzeile, deren erste Spalte so beginnt */
const limit = (label: string) => skill.split('\n').find(l => l.startsWith(`| ${label}`))?.split('|')[2].trim()

describe('skills/journal-cards', () => {
  it('states the same limits as CARD_LIMITS', () => {
    const L = CARD_LIMITS
    expect(limit('Question (`front`)')).toBe(`${L.front} characters`)
    expect(limit('Key point')).toBe(`${L.core} characters`)
    expect(limit('Answer (`back`)')).toBe(`${L.back} characters`)
    expect(limit('List items')).toBe(`${L.listItems}`)
    expect(limit('Mermaid diagram')).toBe(`${L.diagram} characters, one per question and per answer`)
    expect(limit('Answer options')).toBe(`${L.minChoices} to ${L.maxChoices}`)
    expect(limit('A single option')).toBe(`${L.choice} characters, one line, no duplicates`)
  })

  it('names only diagram types the server accepts', () => {
    const list = /line names the type \(([^)]+)\)/.exec(skill)?.[1] ?? ''
    const types = [...list.matchAll(/`([^`]+)`/g)].map(m => m[1])
    expect(types.length).toBeGreaterThan(0)
    for (const type of types) {
      expect(() => add([{ front: `Was zeigt das?\n\n\`\`\`mermaid\n${type}\n\`\`\``, back: 'Antwort' }]), type).not.toThrow()
    }
  })

  it('only shows example cards the server accepts', () => {
    const cards: CardInput[] = [...skill.matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap(m => JSON.parse(m[1]))
    expect(cards.some(c => c.choices)).toBe(true)
    expect(cards.some(c => !c.choices)).toBe(true)
    expect(add(cards).result.added).toBe(cards.length)
  })
})
