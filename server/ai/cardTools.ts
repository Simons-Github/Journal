import type Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import type { Workspace } from './tools.js'

/**
 * Karteikarten für den Assistenten: lesen und Änderungen vorschlagen. Gespeichert wird nichts –
 * der Vorschlag erscheint als Karte im Chat und erst „Übernehmen“ ändert die Karten im Browser.
 */

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss')
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s)

export interface CardProposal {
  edits: { cardId: string; front?: string; back?: string }[]
  create: { deckId: string; front: string; back: string }[]
  remove: string[]
}

const FRONT = z.string().trim().min(1).max(4000)
const BACK = z.string().trim().max(8000)
const listCardsInput = z.object({
  deck_id: z.string().max(64).optional(),
  text: z.string().max(200).optional(),
  flagged: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
})
const proposeInput = z.object({
  edits: z.array(z.object({ card_id: z.string().min(1).max(64), front: FRONT.optional(), back: BACK.optional() })).max(30).optional(),
  new_cards: z.array(z.object({ deck_id: z.string().min(1).max(64), front: FRONT, back: BACK.min(1) })).max(30).optional(),
  delete_ids: z.array(z.string().min(1).max(64)).max(30).optional(),
})

export const CARD_TOOLS: Anthropic.Tool[] = [
  {
    name: 'list_decks',
    description: 'Listet die Karteikarten-Stapel des Nutzers mit ID, Name und Anzahl der Karten.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_cards',
    description: 'Listet Karteikarten mit ID, Stapel, Frage und Antwort (gekürzt). Filter nach Stapel, Text oder zum Bearbeiten gemerkten Karten.',
    input_schema: {
      type: 'object',
      properties: {
        deck_id: { type: 'string', description: 'Nur Karten dieses Stapels (ID aus list_decks)' },
        text: { type: 'string', description: 'Nur Karten, deren Frage oder Antwort diese Wörter enthält' },
        flagged: { type: 'boolean', description: 'Nur Karten, die der Nutzer zum Bearbeiten gemerkt hat' },
        limit: { type: 'integer', description: 'Max. Anzahl (1–100), Standard 30' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'propose_card_changes',
    description: 'Schlägt Änderungen an Karteikarten vor: bestehende Karten umformulieren, neue Karten anlegen, Karten löschen. ' +
      'NICHTS wird gespeichert – der Nutzer sieht eine Karte mit Vorher/Nachher und übernimmt selbst. Pro Antwort höchstens einmal aufrufen. ' +
      'Gute Karten: eine Frage prüft genau eine Sache, die Antwort ist kurz; Lange Karten lieber aufteilen (bestehende ändern + neue anlegen). ' +
      'Bei Multiple-Choice-Karten lassen sich nur Frage und Erklärung (back) ändern, nicht die Antworten. Neue Karten sind immer Frage-Antwort-Karten.',
    input_schema: {
      type: 'object',
      properties: {
        edits: {
          type: 'array',
          description: 'Änderungen an bestehenden Karten; nur die Felder angeben, die sich ändern',
          items: {
            type: 'object',
            properties: { card_id: { type: 'string' }, front: { type: 'string', description: 'Neue Frage' }, back: { type: 'string', description: 'Neue Antwort' } },
            required: ['card_id'],
            additionalProperties: false,
          },
        },
        new_cards: {
          type: 'array',
          items: {
            type: 'object',
            properties: { deck_id: { type: 'string' }, front: { type: 'string' }, back: { type: 'string' } },
            required: ['deck_id', 'front', 'back'],
            additionalProperties: false,
          },
        },
        delete_ids: { type: 'array', items: { type: 'string' }, description: 'IDs von Karten, die gelöscht werden sollen' },
      },
      additionalProperties: false,
    },
  },
]
export const CARD_TOOL_NAMES = new Set(CARD_TOOLS.map(t => t.name))

export function runCardTool(ws: Workspace, name: string, raw: unknown): { result: string; cards?: CardProposal } {
  const json = (v: unknown) => JSON.stringify(v)
  const deckName = (id: string) => ws.decks.find(d => d.id === id)?.name
  switch (name) {
    case 'list_decks':
      return { result: json({ decks: ws.decks.map(d => ({ id: d.id, name: d.name, cards: ws.cards.filter(c => c.deckId === d.id).length, ...((d.archived || ws.resources.find(r => r.id === d.resourceId)?.archived) && { archived: true }) })) }) }
    case 'list_cards': {
      const i = listCardsInput.parse(raw ?? {})
      const words = i.text ? fold(i.text).split(/\s+/).filter(Boolean) : []
      const found = ws.cards
        .filter(c => !i.deck_id || c.deckId === i.deck_id)
        .filter(c => !i.flagged || c.flagged)
        .filter(c => words.every(w => fold(`${c.front} ${c.back}`).includes(w)))
      return {
        result: json({
          total: found.length,
          cards: found.slice(0, i.limit ?? 30).map(c => ({
            id: c.id, deck: deckName(c.deckId), front: clip(c.front, 400), back: clip(c.back, 400),
            ...(c.choices?.length ? { kind: 'multiple_choice', choices: c.choices.map(x => `${x.correct ? '[x]' : '[ ]'} ${clip(x.text, 120)}`) } : {}),
            ...(c.flagged ? { flagged: true } : {}),
            ...(c.archived ? { archived: true } : {}),
          })),
        }),
      }
    }
    case 'propose_card_changes': {
      const i = proposeInput.parse(raw ?? {})
      const notes: string[] = []
      const known = (id: string) => ws.cards.some(c => c.id === id)
      const edits = (i.edits ?? []).filter(e => {
        if (!known(e.card_id)) { notes.push(`Karte ${e.card_id} gibt es nicht.`); return false }
        if (e.front === undefined && e.back === undefined) return false
        return true
      }).map(e => ({ cardId: e.card_id, ...(e.front !== undefined && { front: e.front }), ...(e.back !== undefined && { back: e.back }) }))
      const create = (i.new_cards ?? []).filter(c => {
        if (!deckName(c.deck_id)) { notes.push(`Stapel ${c.deck_id} gibt es nicht; „${clip(c.front, 60)}“ fehlt im Vorschlag.`); return false }
        return true
      }).map(c => ({ deckId: c.deck_id, front: c.front, back: c.back }))
      const remove = [...new Set(i.delete_ids ?? [])].filter(id => {
        if (!known(id)) { notes.push(`Karte ${id} gibt es nicht.`); return false }
        return true
      })
      if (!edits.length && !create.length && !remove.length) {
        return { result: json({ shown_to_user: false, error: 'Der Vorschlag ist leer.', notes }) }
      }
      return {
        result: json({
          shown_to_user: true, saved: false,
          edits: edits.length, new_cards: create.length, deletes: remove.length,
          notes: notes.length ? notes : undefined,
          next: 'Der Nutzer sieht Vorher/Nachher als Karte und übernimmt selbst. Schreibe höchstens 1–2 kurze Sätze und wiederhole die Karten nicht.',
        }),
        cards: { edits, create, remove },
      }
    }
    default:
      return { result: json({ error: `Unbekanntes Werkzeug: ${name}` }) }
  }
}

// ---------- Tutor zur aktuellen Karte ----------
export interface StudyCard {
  id: string; deck: string; front: string; back: string
  choices?: { text: string; correct: boolean }[]
  revealed: boolean
  answer?: string
}

const fence = (s: string) => s.replace(/```mermaid[\s\S]*?```/g, '[Diagramm]').trim()

function cardBlock(c: StudyCard): string {
  return [
    `Deck: ${c.deck || '-'}`,
    `Question: ${fence(c.front)}`,
    c.choices?.length ? `Choices (correct ones marked [x]):\n${c.choices.map(x => `${x.correct ? '[x]' : '[ ]'} ${x.text}`).join('\n')}` : '',
    `${c.choices?.length ? 'Explanation' : 'Answer'} on the card: ${fence(c.back) || '-'}`,
    c.answer?.trim() ? `What the learner wrote or said as their answer: ${c.answer.trim()}` : '',
  ].filter(Boolean).join('\n')
}

export function tutorPrompt(lang: 'de' | 'en', c: StudyCard): string {
  return [
    'You are a patient tutor inside a flashcard app. The learner is studying ONE card right now and talks to you, often by voice; your answers are read aloud.',
    `Answer in ${lang === 'de' ? 'German' : 'English'} unless the learner uses another language.`,
    '',
    'The card:',
    cardBlock(c),
    '',
    c.revealed
      ? 'The answer is REVEALED. Explain freely: why it is correct, intuition, an example, common mistakes, how it connects to related ideas. If the learner wrote an answer, say briefly what was right and what was missing.'
      : 'The answer is NOT revealed yet. Do NOT state the answer, not even partially or by paraphrase, and do not confirm or reject guesses with the solution. Give one hint at a time (a guiding question, an analogy, the first step), getting more concrete only if the learner asks again. If they insist on the answer, tell them to reveal the card.',
    '',
    'Style: spoken language, 1–4 short sentences. No lists, headings, markdown, tables, LaTeX or emojis; write formulas in words. Ask at most one question back.',
    'Stay with this card and its topic. You cannot change cards; for that the learner uses the "Assistent" tab.',
  ].join('\n')
}

/** Zusatz zum normalen Assistenten, wenn er aus der Lernsitzung geöffnet wird */
export function studyHint(c: StudyCard): string {
  return [
    '',
    `The user is in a study session. The card on screen has id ${c.id} (deck "${c.deck}"). When they say "this card" they mean it:`,
    cardBlock({ ...c, answer: undefined }),
    'Use propose_card_changes to improve, split or delete cards; never claim a card was changed.',
  ].join('\n')
}
