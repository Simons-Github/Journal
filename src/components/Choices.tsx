import { useLayoutEffect, useRef } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { MAX_CHOICES, MIN_CHOICES, Verdict, checkChoices } from '../choice'
import type { Choice } from '../store'
import { t as tr } from '../i18n'
import { parseInline } from '../cardText'

export const emptyChoices = (): Choice[] => Array.from({ length: 4 }, () => ({ text: '', correct: false }))

const inline = (text: string) => parseInline(text).map((p, i) =>
  p.kind === 'bold' ? <strong key={i}>{p.text}</strong> : p.kind === 'code' ? <code key={i}>{p.text}</code> : <span key={i}>{p.text}</span>)

const Box = ({ on }: { on: boolean }) => <span className={`choice-box ${on ? 'on' : ''}`} aria-hidden>{on && <Check size={13} strokeWidth={3} />}</span>

/** Antwortmöglichkeiten bearbeiten: Häkchen heißt richtig. Enter springt in die nächste Zeile. */
export function ChoiceEditor({ choices, onChange }: { choices: Choice[]; onChange: (c: Choice[]) => void }) {
  const list = useRef<HTMLDivElement>(null)
  const focus = (i: number) => list.current?.querySelectorAll<HTMLInputElement>('input[type="text"]')[i]?.focus()
  /** Eine neue Zeile bekommt den Fokus, sobald sie da ist */
  const added = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (added.current !== null) focus(added.current)
    added.current = null
  }, [choices.length])
  const set = (i: number, p: Partial<Choice>) => onChange(choices.map((c, n) => (n === i ? { ...c, ...p } : c)))
  const add = () => { if (choices.length < MAX_CHOICES) { added.current = choices.length; onChange([...choices, { text: '', correct: false }]) } }
  return (
    <div className="choice-editor" ref={list} role="group" aria-label={tr('Antwortmöglichkeiten')}>
      <p className="format-hint">{tr('Hake alle richtigen Antworten an. Es dürfen eine, mehrere oder keine sein.')}</p>
      <div className="choice-group">
      {choices.map((c, i) => (
        <div key={i} className="choice-edit-row">
          <label className="choice-mark" title={tr('Richtig')}>
            <input type="checkbox" checked={c.correct} onChange={e => set(i, { correct: e.target.checked })} aria-label={tr('Antwort {n} ist richtig', { n: i + 1 })} />
            <Box on={c.correct} />
          </label>
          <input type="text" value={c.text} placeholder={tr('Antwort {n}', { n: i + 1 })} aria-label={tr('Antwort {n}', { n: i + 1 })}
            onChange={e => set(i, { text: e.target.value })}
            onKeyDown={e => {
              if (e.key !== 'Enter' || e.metaKey || e.ctrlKey) return
              e.preventDefault()
              if (i === choices.length - 1) add()
              else focus(i + 1)
            }} />
          <button type="button" className="icon-btn" aria-label={tr('Antwort {n} entfernen', { n: i + 1 })} disabled={choices.length <= MIN_CHOICES}
            onClick={() => onChange(choices.filter((_, n) => n !== i))}><X size={15} /></button>
        </div>
      ))}
      </div>
      {choices.length < MAX_CHOICES && <button type="button" className="chip choice-add" onClick={add}><Plus size={13} />{tr('Antwort')}</button>}
    </div>
  )
}

/** Antworten in der Kartenliste, die richtigen sind angehakt */
export function ChoiceList({ choices }: { choices: Choice[] }) {
  return (
    <>
      <ul className="choice-group choice-list">
        {choices.map((c, i) => (
          <li key={i} className={c.correct ? 'correct' : ''}>
            <Box on={c.correct} />
            <span>{inline(c.text)}{c.correct && <span className="sr-only"> ({tr('Richtig')})</span>}</span>
          </li>
        ))}
      </ul>
      {!choices.some(c => c.correct) && <p className="muted small">{tr('Keine Antwort ist richtig.')}</p>}
    </>
  )
}

const VERDICT_LABEL: Record<Verdict, string> = { hit: 'gewusst', missed: 'übersehen', wrong: 'falsch', ok: '' }

/**
 * Antworten in der Lernsitzung. Immer Kästchen, nie Radioknöpfe: sonst verriete die Form, wie viele richtig sind.
 * `order` ist die gemischte Anzeigereihenfolge, `selected` zählt in der gespeicherten.
 */
export function ChoiceQuiz({ choices, order, selected, revealed, onToggle, onReveal }: {
  choices: Choice[]; order: number[]; selected: ReadonlySet<number>; revealed: boolean; onToggle: (i: number) => void; onReveal: () => void
}) {
  const result = revealed ? checkChoices(choices, selected) : null
  return (
    <div className="choice-quiz">
      {result
        ? <p className="choice-hint" role="status">{result.correct ? tr('Richtig!') : tr('Leider nicht ganz.')}{!choices.some(c => c.correct) && ' ' + tr('Keine Antwort ist richtig.')}</p>
        : <p className="choice-hint">{tr('Keine, eine oder mehrere Antworten können richtig sein.')}</p>}
      <div className="choice-group" role="group" aria-label={tr('Antwortmöglichkeiten')}>
        {order.map((i, pos) => {
          const verdict = result?.verdicts[i]
          return (
            <button key={i} type="button" role="checkbox" aria-checked={selected.has(i)} disabled={revealed}
              className={`choice-option ${verdict ?? (selected.has(i) ? 'selected' : '')}`}
              // Ein Mausklick gibt den Fokus ab, damit Enter weiterhin die Auswahl prüft
              onClick={e => { if (e.detail) e.currentTarget.blur(); onToggle(i) }}>
              {/* Nach dem Prüfen ersetzt das Ergebnis das Kästchen: Haken = richtig, Kreuz = falsch angekreuzt */}
              {verdict
                ? <span className="choice-mark-result" aria-hidden>{verdict === 'wrong' ? <X size={18} /> : verdict !== 'ok' && <Check size={18} />}</span>
                : <Box on={selected.has(i)} />}
              <span className="choice-text">{inline(choices[i].text)}</span>
              {verdict ? verdict !== 'ok' && <span className="choice-verdict">{tr(VERDICT_LABEL[verdict])}</span> : <kbd>{pos + 1}</kbd>}
            </button>
          )
        })}
      </div>
      {!revealed && <button className="btn primary choice-check" onClick={onReveal}>{selected.size ? tr('Antwort prüfen') : tr('Keine ist richtig')} <kbd>↵</kbd></button>}
    </div>
  )
}
