import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Check, Pencil, Play, Trash2 } from 'lucide-react'
import { Card, Deck, useStore } from '../store'
import { GRADES, Grade, dueQueue, intervalLabel, isDue, isNew, newSchedule, review } from '../srs'
import { dueLabel, fmtDate, today, uid } from '../utils'
import { AutoText, Empty, PageHeader, Section } from '../components/ui'
import { CardText } from '../components/CardText'
import { t as tr } from '../i18n'

const GRADE_LABEL: Record<Grade, string> = { again: 'Nochmal', hard: 'Schwer', good: 'Gut', easy: 'Leicht' }

export function newCard(deckId: string, front = '', back = ''): Card {
  return { id: uid(), deckId, front, back, createdAt: new Date().toISOString(), ...newSchedule() }
}

/** Karten, die heute dran sind (fällige und bis zu 20 neue pro Stapel-Auswahl) */
export const studyQueue = (cards: Card[]) => dueQueue(cards)

// ---------- Übersicht ----------
export default function Quiz() {
  const { db, add } = useStore()
  const nav = useNavigate()
  const [study, setStudy] = useState<string[] | null>(null)
  const t = today()

  const decks = db.decks.map(d => {
    const cards = db.cards.filter(c => c.deckId === d.id)
    return { deck: d, total: cards.length, due: dueQueue(cards, t).length }
  })
  const queue = useMemo(() => studyQueue(db.cards), [db.cards])

  if (study) return <StudySession ids={study} onClose={() => setStudy(null)} />

  const createDeck = () => {
    const deck: Deck = { id: uid(), name: '', icon: '🗂️', createdAt: new Date().toISOString() }
    add('decks', deck)
    nav(`/quiz/${deck.id}`)
  }

  return (
    <>
      <PageHeader icon="🧠" title="Quiz" />

      <Section title="Heute" actions={queue.length > 0 && (
        <button className="btn primary" onClick={() => setStudy(queue.map(c => c.id))}><Play size={15} />{tr('Lernen')}</button>
      )}>
        {queue.length > 0
          ? <p className="quiz-today"><strong>{queue.length}</strong> {queue.length === 1 ? tr('Karte wartet auf dich.') : tr('Karten warten auf dich.')}</p>
          : <Empty>{db.cards.length ? 'Für heute bist du durch. Komm morgen wieder.' : 'Lege einen Stapel an und füge Karten hinzu, dann beginnt die Wiederholung.'}</Empty>}
      </Section>

      <Section title="Stapel">
        <div className="gallery">
          {decks.map(({ deck, total, due }) => {
            const subject = db.resources.find(r => r.id === deck.resourceId)
            return (
              <Link key={deck.id} to={`/quiz/${deck.id}`} className="gallery-card">
                <div className="area-icon">{deck.icon}</div>
                <div className="gc-title">{deck.name || tr('Unbenannt')}</div>
                {subject && <div className="muted small">{subject.icon} {subject.name}</div>}
                <div className="muted small">
                  {tr('{n} Karten', { n: total })}{due > 0 && <> · <span className="quiz-due">{tr('{n} fällig', { n: due })}</span></>}
                </div>
              </Link>
            )
          })}
          <button className="gallery-card add-card" onClick={createDeck}>+ {tr('Neuer Stapel')}</button>
        </div>
      </Section>
    </>
  )
}

// ---------- Ein Stapel ----------
export function DeckPage() {
  const { id } = useParams()
  const { db, add, patch, update } = useStore()
  const nav = useNavigate()
  const [study, setStudy] = useState<string[] | null>(null)
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [bulk, setBulk] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const deck = db.decks.find(d => d.id === id)
  const cards = db.cards.filter(c => c.deckId === id)
  const t = today()

  if (!deck) return <><PageHeader title="" /><Empty>Diesen Stapel gibt es nicht.</Empty><Link className="link" to="/quiz">{tr('Zurück zum Quiz')}</Link></>
  if (study) return <StudySession ids={study} onClose={() => setStudy(null)} />

  const queue = studyQueue(cards)
  const addOne = () => {
    if (!front.trim() || !back.trim()) return
    add('cards', newCard(deck.id, front.trim(), back.trim()))
    setFront(''); setBack('')
    frontRef.current?.focus()
  }
  /** Eine Karte pro Zeile: „Frage :: Antwort“ (auch Tab als Trenner, wie beim Export aus Anki oder Tabellen) */
  const parsed = bulkText.split('\n').map(l => l.split(/ :: |\t|::/)).filter(p => p.length >= 2 && p[0].trim() && p.slice(1).join(' ').trim())
  /** „<br>“ wird zum Zeilenumbruch (so exportiert auch Anki mehrzeilige Felder) */
  const lines = (s: string) => s.replace(/<br\s*\/?>/gi, '\n').trim()
  const addBulk = () => {
    if (!parsed.length) return
    update(d => { d.cards.unshift(...parsed.map(p => newCard(deck.id, lines(p[0]), lines(p.slice(1).join(' :: '))))) })
    setBulkText(''); setBulk(false)
  }
  const removeDeck = () => {
    if (cards.length && !confirm(tr('Stapel „{name}“ mit {n} Karten löschen?', { name: deck.name || tr('Unbenannt'), n: cards.length }))) return
    update(d => { d.decks = d.decks.filter(x => x.id !== deck.id); d.cards = d.cards.filter(c => c.deckId !== deck.id) })
    nav('/quiz')
  }
  const subjects = db.resources

  return (
    <>
      <Link to="/quiz" className="back-link"><ArrowLeft size={15} />{tr('Quiz')}</Link>
      <header className="page-header">
        <input className="page-title page-title-input" value={deck.name} placeholder={tr('Name des Stapels')} autoFocus={!deck.name}
          aria-label={tr('Name des Stapels')} onChange={e => patch('decks', deck.id, { name: e.target.value })} />
        <div className="deck-meta">
          <select value={deck.resourceId || ''} aria-label={tr('Fach')} onChange={e => patch('decks', deck.id, { resourceId: e.target.value || undefined })}>
            <option value="">{tr('Ohne Fach')}</option>
            {subjects.map(r => <option key={r.id} value={r.id}>{r.icon} {r.name}</option>)}
          </select>
          <button className="btn danger" onClick={removeDeck}><Trash2 size={15} />{tr('Stapel löschen')}</button>
        </div>
      </header>

      <Section title="Lernen" actions={queue.length > 0 && (
        <button className="btn primary" onClick={() => setStudy(queue.map(c => c.id))}><Play size={15} />{tr('Lernen')} ({queue.length})</button>
      )}>
        {queue.length > 0
          ? <p className="quiz-today"><strong>{queue.length}</strong> {queue.length === 1 ? tr('Karte ist heute dran.') : tr('Karten sind heute dran.')}</p>
          : <Empty>{cards.length ? 'Heute ist nichts fällig.' : 'Noch keine Karten. Füge unten die erste hinzu.'}</Empty>}
      </Section>

      <Section title="Neue Karte" actions={<button className="chip" onClick={() => setBulk(b => !b)}>{bulk ? tr('Einzeln') : tr('Mehrere einfügen')}</button>}>
        {bulk ? (
          <div className="card-form">
            <p className="hint">{tr('Eine Karte pro Zeile, Frage und Antwort getrennt durch „::“ oder einen Tabulator. <br> macht einen Zeilenumbruch.')}</p>
            <textarea rows={6} value={bulkText} placeholder={'Hauptstadt von Frankreich :: Paris\nZellorganelle der Atmung :: Mitochondrium'} onChange={e => setBulkText(e.target.value)} />
            <div className="form-actions">
              <button className="btn primary" disabled={!parsed.length} onClick={addBulk}>{tr('{n} Karten hinzufügen', { n: parsed.length })}</button>
            </div>
          </div>
        ) : (
          <div className="card-form" onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addOne() } }}>
            <label className="field-label">{tr('Frage')}<textarea ref={frontRef} rows={2} value={front} onChange={e => setFront(e.target.value)} /></label>
            <label className="field-label">{tr('Antwort')}<textarea rows={4} value={back} onChange={e => setBack(e.target.value)} placeholder={tr('Kernaussage zuerst. Leerzeile, dann Details als Liste.')} /></label>
            <p className="format-hint">{tr('Formatierung: **fett**, `Code`, „- “ für Aufzählungen, „1. “ für Reihenfolgen')}</p>
            {back.trim() && <div className="card-preview"><div className="study-label">{tr('Vorschau')}</div><CardText text={back} /></div>}
            <div className="form-actions">
              <span className="muted small">{tr('Mit ⌘/Strg + Enter hinzufügen')}</span>
              <button className="btn primary" disabled={!front.trim() || !back.trim()} onClick={addOne}>{tr('Karte hinzufügen')}</button>
            </div>
          </div>
        )}
      </Section>

      <Section title="Karten">
        {cards.length ? (
          <div className="card-rows">
            {cards.map(c => (
              <div key={c.id} className="card-row">
                {editing === c.id || !c.front.trim() || !c.back.trim() ? (
                  <div className="card-edit">
                    <AutoText minRows={1} value={c.front} onChange={front => { setEditing(c.id); patch('cards', c.id, { front }) }} placeholder={tr('Frage')} />
                    <AutoText minRows={3} value={c.back} onChange={back => { setEditing(c.id); patch('cards', c.id, { back }) }} placeholder={tr('Antwort')} />
                  </div>
                ) : (
                  <div className="card-view">
                    <CardText text={c.front} className="card-question" />
                    <CardText text={c.back} />
                  </div>
                )}
                <div className="card-row-meta">
                  <span className={`small ${isDue(c, t) ? 'quiz-due' : 'muted'}`}>{isNew(c) ? tr('Neu') : dueLabel(c.due)}</span>
                  <button className="icon-btn" aria-label={editing === c.id ? tr('Fertig') : tr('Karte bearbeiten')} onClick={() => setEditing(editing === c.id ? null : c.id)}>
                    {editing === c.id ? <Check size={15} /> : <Pencil size={15} />}
                  </button>
                  <button className="icon-btn" aria-label={tr('Karte löschen')} onClick={() => update(d => { d.cards = d.cards.filter(x => x.id !== c.id) })}><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        ) : <Empty>Keine Karten</Empty>}
      </Section>
    </>
  )
}

// ---------- Lernsitzung (Active Recall) ----------
function StudySession({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { db, patch } = useStore()
  const [queue, setQueue] = useState(ids)
  const [revealed, setRevealed] = useState(false)
  const [answer, setAnswer] = useState('')
  // Zeitpunkt, zu dem die Karte erschien: Vorschau und Ergebnis rechnen damit dasselbe Intervall aus
  const [shown, setShown] = useState(() => new Date())
  const [stats, setStats] = useState({ done: 0, again: 0 })
  const total = ids.length
  const card = db.cards.find(c => c.id === queue[0])
  const deck = db.decks.find(d => d.id === card?.deckId)

  const grade = (g: Grade) => {
    if (!card) return
    const { patch: next, learning, minutes } = review(card, g, shown)
    patch('cards', card.id, next)
    // Karten in den Lernschritten kommen nach ein paar anderen wieder; alles andere ist für heute erledigt
    const gap = minutes <= 2 ? 3 : 6
    setQueue(q => learning ? [...q.slice(1, 1 + gap), card.id, ...q.slice(1 + gap)] : q.slice(1))
    setStats(s => ({ done: s.done + (learning ? 0 : 1), again: s.again + (g === 'again' ? 1 : 0) }))
    setRevealed(false); setAnswer(''); setShown(new Date())
  }

  const state = useRef({ revealed, card, grade })
  state.current = { revealed, card, grade }
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
      const s = state.current
      if (e.key === 'Escape') return onClose()
      if (!s.card) return
      if (!s.revealed) {
        if ((e.key === ' ' && !typing) || (e.key === 'Enter' && (!typing || e.metaKey || e.ctrlKey))) { e.preventDefault(); setRevealed(true) }
      } else if (!typing && e.key >= '1' && e.key <= '4') s.grade(GRADES[Number(e.key) - 1])
      else if (!typing && e.key === ' ') { e.preventDefault(); s.grade('good') }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  if (!card) {
    const next = db.cards.filter(c => !isDue(c)).map(c => c.due).sort()[0]
    return (
      <div className="study study-done">
        <h1 className="page-title">{tr('Geschafft')}</h1>
        <p className="lead">{tr('{n} Karten gelernt.', { n: stats.done })}{stats.again > 0 && ' ' + tr('{n} davon brauchten einen zweiten Anlauf.', { n: stats.again })}</p>
        {next && <p className="muted">{tr('Die nächste Karte ist {date} dran.', { date: dueLabel(next) || fmtDate(next) })}</p>}
        <button className="btn primary" onClick={onClose}>{tr('Fertig')}</button>
      </div>
    )
  }

  return (
    <div className="study">
      <div className="study-top">
        <button className="btn" onClick={onClose}><ArrowLeft size={15} />{tr('Beenden')}</button>
        <span className="muted small">{deck ? `${deck.icon} ${deck.name}` : ''}</span>
        <span className="muted small study-count">{Math.min(stats.done + 1, total)} / {total}</span>
      </div>
      <div className="study-bar"><span style={{ width: `${(stats.done / total) * 100}%` }} /></div>

      <div className="study-card">
        <div className="study-label">{tr('Frage')}</div>
        <CardText text={card.front} className="study-question" />
        {!revealed ? (
          <>
            <textarea className="study-answer" rows={3} value={answer} autoFocus placeholder={tr('Deine Antwort (optional) – erst überlegen, dann aufdecken')}
              onChange={e => setAnswer(e.target.value)} />
            <button className="btn primary study-reveal" onClick={() => setRevealed(true)}>{tr('Antwort zeigen')} <kbd>⌘↵</kbd></button>
          </>
        ) : (
          <>
            {answer.trim() && <><div className="study-label">{tr('Deine Antwort')}</div><div className="study-text study-mine">{answer}</div></>}
            <div className="study-label study-label-answer">{tr('Antwort')}</div>
            <CardText text={card.back} className="study-back" />
          </>
        )}
      </div>

      {revealed && (
        <div className="grade-row" role="group" aria-label={tr('Wie gut wusstest du es?')}>
          {GRADES.map((g, i) => (
            <button key={g} className={`grade grade-${g}`} onClick={() => grade(g)}>
              <span className="grade-name">{tr(GRADE_LABEL[g])}</span>
              <span className="grade-next">{intervalLabel(card, g, shown)}</span>
              <kbd>{i + 1}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
