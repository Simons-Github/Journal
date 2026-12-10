import { describe, expect, it } from 'vitest'
import { runCardTool, studyHint, tutorPrompt, type StudyCard } from './cardTools.js'
import type { Workspace } from './tools.js'

const ws = {
  tasks: [], projects: [], goals: [], notes: [], books: [], fog: [], areas: [], resources: [],
  decks: [{ id: 'd1', name: 'Biochemie' }],
  cards: [
    { id: 'c1', deckId: 'd1', front: 'Was macht die ATP-Synthase?', back: 'Bildet ATP aus ADP und Phosphat' },
    { id: 'c2', deckId: 'd1', front: 'Welche sind Purine?', back: '', choices: [{ text: 'Adenin', correct: true }, { text: 'Uracil', correct: false }], flagged: true },
  ],
} as unknown as Workspace

const parse = (r: { result: string }) => JSON.parse(r.result)

describe('Karten-Werkzeuge', () => {
  it('listet Stapel mit Anzahl und filtert Karten', () => {
    expect(parse(runCardTool(ws, 'list_decks', {})).decks).toEqual([{ id: 'd1', name: 'Biochemie', cards: 2 }])
    expect(parse(runCardTool(ws, 'list_cards', { text: 'atp' })).cards.map((c: { id: string }) => c.id)).toEqual(['c1'])
    const flagged = parse(runCardTool(ws, 'list_cards', { flagged: true })).cards
    expect(flagged).toHaveLength(1)
    expect(flagged[0]).toMatchObject({ id: 'c2', kind: 'multiple_choice', choices: ['[x] Adenin', '[ ] Uracil'] })
  })

  it('macht aus dem Vorschlag eine Karte und lässt Unbekanntes weg', () => {
    const r = runCardTool(ws, 'propose_card_changes', {
      edits: [{ card_id: 'c1', front: 'Welche Aufgabe hat F₀?' }, { card_id: 'nope', front: 'x' }, { card_id: 'c2' }],
      new_cards: [{ deck_id: 'd1', front: 'Wie entsteht ATP in F₁?', back: 'Durch Rotation' }, { deck_id: 'zz', front: 'a', back: 'b' }],
      delete_ids: ['c2', 'c2'],
    })
    expect(r.cards).toEqual({
      edits: [{ cardId: 'c1', front: 'Welche Aufgabe hat F₀?' }],
      create: [{ deckId: 'd1', front: 'Wie entsteht ATP in F₁?', back: 'Durch Rotation' }],
      remove: ['c2'],
    })
    const out = parse(r)
    expect(out.saved).toBe(false)
    expect(out.notes).toHaveLength(2)
  })

  it('zeigt einen leeren Vorschlag nicht an', () => {
    const r = runCardTool(ws, 'propose_card_changes', { edits: [{ card_id: 'nope', back: 'x' }] })
    expect(r.cards).toBeUndefined()
    expect(parse(r).shown_to_user).toBe(false)
  })
})

describe('Tutor', () => {
  const card: StudyCard = { id: 'c1', deck: 'Biochemie', front: 'Was macht die ATP-Synthase?', back: 'Bildet ATP', revealed: false, answer: 'Irgendwas mit Energie' }

  it('verrät vor dem Aufdecken nichts und erklärt danach', () => {
    const before = tutorPrompt('de', card)
    expect(before).toContain('NOT revealed')
    expect(before).toContain('Do NOT state the answer')
    expect(before).toContain('Irgendwas mit Energie')
    expect(before).toContain('German')
    const after = tutorPrompt('en', { ...card, revealed: true })
    expect(after).toContain('REVEALED')
    expect(after).not.toContain('Do NOT state the answer')
  })

  it('ersetzt Diagramme und nennt die Karte für den Assistenten', () => {
    const p = tutorPrompt('de', { ...card, front: 'Ablauf?\n```mermaid\ngraph TD; A-->B\n```' })
    expect(p).toContain('[Diagramm]')
    expect(p).not.toContain('graph TD')
    expect(studyHint(card)).toContain('id c1')
    expect(studyHint(card)).not.toContain('Irgendwas mit Energie')
  })
})
