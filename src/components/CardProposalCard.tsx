import { useState } from 'react'
import { Check as CheckIcon, Layers } from 'lucide-react'
import type { AiCardProposal } from '../api'
import { Card, useStore } from '../store'
import { newSchedule } from '../srs'
import { uid } from '../utils'
import { t } from '../i18n'

/** Was aus einem Kartenvorschlag geworden ist (wird mit dem Chat gespeichert) */
export type CardProposalResult = { status: 'applied'; count: number } | { status: 'dismissed' }

type Row =
  | { kind: 'edit'; on: boolean; cardId: string; front?: string; back?: string }
  | { kind: 'create'; on: boolean; deckId: string; front: string; back: string }
  | { kind: 'remove'; on: boolean; cardId: string }

/** Wie newCard in der Quiz-Seite (dort nicht importiert, damit die Seite nicht im Assistenten landet) */
const newCard = (deckId: string, front: string, back: string): Card =>
  ({ id: uid(), deckId, front, back, createdAt: new Date().toISOString(), ...newSchedule() })

const clip = (s: string, n = 220) => (s.length > n ? s.slice(0, n) + '…' : s)

/**
 * Vorschlag des Assistenten für Karteikarten: Vorher/Nachher ansehen, einzelne Punkte abwählen, übernehmen.
 * Erst „Übernehmen“ ändert die Karten. Der alte Text kommt aus dem aktuellen Stand im Browser.
 */
export function CardProposalCard({ proposal, result, disabled, onResolve }: {
  proposal: AiCardProposal
  result?: CardProposalResult
  disabled?: boolean
  onResolve: (r: CardProposalResult) => void
}) {
  const { db, update } = useStore()
  const [rows, setRows] = useState<Row[]>(() => [
    ...proposal.edits.map(e => ({ kind: 'edit' as const, on: true, ...e })),
    ...proposal.create.map(c => ({ kind: 'create' as const, on: true, ...c })),
    // Löschen ist nicht rückgängig zu machen: nicht vorausgewählt
    ...proposal.remove.map(cardId => ({ kind: 'remove' as const, on: false, cardId })),
  ])

  if (result?.status === 'applied') {
    return <div className="ai-card done"><CheckIcon size={16} strokeWidth={2.2} /><span>{t(result.count === 1 ? '1 Kartenänderung übernommen' : '{n} Kartenänderungen übernommen', { n: result.count })}</span></div>
  }
  if (result?.status === 'dismissed') return <div className="ai-card done muted"><span>{t('Vorschlag verworfen')}</span></div>

  const cardOf = (id: string) => db.cards.find(c => c.id === id)
  const deckOf = (id: string) => db.decks.find(d => d.id === id)
  // Inzwischen gelöschte Karten oder Stapel lassen sich nicht mehr übernehmen
  const valid = (r: Row) => (r.kind === 'create' ? !!deckOf(r.deckId) : !!cardOf(r.cardId))
  const chosen = rows.filter(r => r.on && valid(r))
  const set = (i: number, on: boolean) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, on } : r)))

  function accept() {
    if (!chosen.length) return
    const created = chosen.flatMap(r => (r.kind === 'create' ? [newCard(r.deckId, r.front, r.back)] : []))
    const gone = new Set(chosen.flatMap(r => (r.kind === 'remove' ? [r.cardId] : [])))
    const edits = new Map(chosen.flatMap(r => (r.kind === 'edit' ? [[r.cardId, r] as const] : [])))
    update(d => {
      d.cards = d.cards
        .filter(c => !gone.has(c.id))
        .map(c => {
          const e = edits.get(c.id)
          return e ? { ...c, ...(e.front !== undefined && { front: e.front }), ...(e.back !== undefined && { back: e.back }) } : c
        })
      d.cards.unshift(...created)
    })
    onResolve({ status: 'applied', count: chosen.length })
  }

  return (
    <div className="ai-card">
      <div className="ai-card-head"><Layers size={16} strokeWidth={2} />{t('Vorgeschlagene Kartenänderungen')}</div>
      <ul className="ai-rows card-diff">
        {rows.map((r, i) => {
          const ok = valid(r)
          const old = r.kind !== 'create' ? cardOf(r.cardId) : undefined
          const deck = r.kind === 'create' ? deckOf(r.deckId) : old && deckOf(old.deckId)
          const label = r.kind === 'edit' ? t('Ändern') : r.kind === 'create' ? t('Neue Karte') : t('Löschen')
          return (
            <li key={i} className={r.on && ok ? '' : 'off'}>
              <input type="checkbox" checked={r.on && ok} disabled={!ok} onChange={e => set(i, e.target.checked)} aria-label={t('Übernehmen')} />
              <div className="ai-row-main">
                <div className="card-diff-kind">{label}{deck ? ` · ${deck.icon} ${deck.name}` : ''}{!ok && ` · ${t('nicht mehr vorhanden')}`}</div>
                {r.kind === 'edit' && old && (<>
                  {r.front !== undefined && r.front !== old.front && <><del>{clip(old.front)}</del><ins>{clip(r.front)}</ins></>}
                  {r.front === undefined && <div className="card-diff-same">{clip(old.front, 120)}</div>}
                  {r.back !== undefined && r.back !== old.back && <><del>{clip(old.back)}</del><ins>{clip(r.back)}</ins></>}
                </>)}
                {r.kind === 'create' && <><ins>{clip(r.front)}</ins><ins className="card-diff-back">{clip(r.back)}</ins></>}
                {r.kind === 'remove' && old && <del>{clip(old.front)}</del>}
              </div>
            </li>
          )
        })}
      </ul>
      <div className="ai-card-actions">
        <button className="btn primary" onClick={accept} disabled={disabled || !chosen.length}>
          {t(chosen.length === 1 ? '1 Änderung übernehmen' : '{n} Änderungen übernehmen', { n: chosen.length })}
        </button>
        <button className="btn danger" onClick={() => onResolve({ status: 'dismissed' })} disabled={disabled}>{t('Verwerfen')}</button>
      </div>
    </div>
  )
}
