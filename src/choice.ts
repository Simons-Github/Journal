import type { Card, Choice } from './store'

/** Multiple-Choice-Karten: beliebig viele Antworten können richtig sein, auch keine. mcp/ops.ts prüft dieselben Grenzen. */
export const MIN_CHOICES = 2
export const MAX_CHOICES = 8

export const isChoice = (c: Pick<Card, 'choices'>): c is { choices: Choice[] } => Array.isArray(c.choices) && c.choices.length > 0

/** Leere Zeilen aus dem Editor fallen beim Speichern weg */
export const cleanChoices = (choices: Choice[]): Choice[] =>
  choices.map(c => ({ text: c.text.trim(), correct: c.correct })).filter(c => c.text)

/** Fertig zum Speichern: eine Frage und entweder eine Antwort oder genügend Auswahlmöglichkeiten (Erklärung optional) */
export const isComplete = (c: Pick<Card, 'front' | 'back' | 'choices'>) =>
  !!c.front.trim() && (isChoice(c) ? c.choices.length >= MIN_CHOICES && c.choices.every(x => x.text.trim()) : !!c.back.trim())

export type Verdict =
  | 'hit' // richtig und angekreuzt
  | 'missed' // richtig, aber nicht angekreuzt
  | 'wrong' // falsch, aber angekreuzt
  | 'ok' // falsch und nicht angekreuzt

/** Richtig beantwortet ist die Karte nur, wenn genau die richtigen Antworten angekreuzt sind */
export function checkChoices(choices: Choice[], selected: ReadonlySet<number>): { correct: boolean; verdicts: Verdict[] } {
  const verdicts = choices.map((c, i): Verdict => (c.correct ? (selected.has(i) ? 'hit' : 'missed') : selected.has(i) ? 'wrong' : 'ok'))
  return { correct: verdicts.every(v => v === 'hit' || v === 'ok'), verdicts }
}

/** Zufällige Reihenfolge der Positionen 0 … n-1, damit man sich nicht die Stelle statt der Antwort merkt */
export function shuffledOrder(n: number, random = Math.random): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}
