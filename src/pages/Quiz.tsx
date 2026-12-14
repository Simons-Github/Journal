import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Archive, ArchiveRestore, ArrowLeft, Bookmark, Check, FolderKanban, Pencil, Play, Sparkles, Target, Trash2 } from 'lucide-react'
import { Card, Choice, Deck, Resource, activeCards, isDeckArchived, isSubjectArchived, quizSubjects, studyArea, subjectLink, useStore } from '../store'
import { GRADES, Grade, LEARN_AHEAD, dueQueue, intervalLabel, isDue, isNew, newSchedule, review } from '../srs'
import { dueLabel, fmtDate, today, uid } from '../utils'
import { AutoText, BackLink, Empty, PageHeader, Section, Segmented } from '../components/ui'
import { CardText } from '../components/CardText'
import { ChoiceEditor, ChoiceList, ChoiceQuiz, emptyChoices } from '../components/Choices'
import { MIN_CHOICES, checkChoices, cleanChoices, isChoice, isComplete, shuffledOrder } from '../choice'
import { AnswerField, type Voice } from '../components/AnswerField'
import type { VoiceNote } from '../components/useRecorder'
import { api } from '../api'
import { useSync } from '../sync'
import { useEditor } from '../components/Editor'
import { useHoldDrag } from '../components/useHoldDrag'
import { openAssistant, setStudyCard } from '../components/studyCard'
import { t as tr } from '../i18n'

/** Ziehziel fürs Archivieren; keine Fach-ID kann so heißen */
const ARCHIVE = '__archive'

const GRADE_LABEL: Record<Grade, string> = { again: 'Nochmal', hard: 'Schwer', good: 'Gut', easy: 'Leicht' }

export function newCard(deckId: string, front = '', back = '', choices?: Choice[]): Card {
  return { id: uid(), deckId, front, back, createdAt: new Date().toISOString(), ...newSchedule(), ...(choices && { choices }) }
}

/** Karten, die heute dran sind (fällige und bis zu 20 neue pro Stapel-Auswahl) */
export const studyQueue = (cards: Card[]) => dueQueue(cards)

// ---------- Übersicht ----------
export default function Quiz() {
  const { db, add, patch } = useStore()
  const nav = useNavigate()
  const [study, setStudy] = useState<string[] | null>(null)
  const ed = useEditor()
  const t = today()

  const [showArchive, setShowArchive] = useState(false)
  const active = useMemo(() => activeCards(db), [db.cards, db.decks, db.resources])
  const summary = (d: Deck) => ({
    deck: d,
    total: db.cards.filter(c => c.deckId === d.id && !c.archived).length,
    due: dueQueue(active.filter(c => c.deckId === d.id), t).length,
  })
  const decks = db.decks.filter(d => !isDeckArchived(db, d)).map(summary)
  const subjects = quizSubjects(db)
  /** Stapel, deren Fach es nicht (mehr) gibt, gelten als ohne Fach */
  const loose = decks.filter(d => !subjects.some(r => r.id === d.deck.resourceId))
  const queue = useMemo(() => studyQueue(active), [active])
  // Ziel '' ist „Ohne Fach“
  const { drag, start } = useHoldDrag((id, resourceId) => {
    if (resourceId === ARCHIVE) return patch('decks', id, { archived: true })
    const from = loose.some(d => d.deck.id === id) ? '' : db.decks.find(d => d.id === id)?.resourceId
    if (from !== resourceId) patch('decks', id, { resourceId: resourceId || undefined })
  })
  const dragged = drag && db.decks.find(d => d.id === drag.id)
  const flagged = active.filter(c => c.flagged)
  // Archiv: Fächer samt ihren Stapeln, einzeln archivierte Stapel und einzeln archivierte Karten
  const oldSubjects = db.resources.filter(r => r.archived)
  const oldDecks = db.decks.filter(d => d.archived && !isSubjectArchived(db, d.resourceId))
  const oldCards = db.cards.filter(c => c.archived && db.decks.some(d => d.id === c.deckId && !isDeckArchived(db, d)))
  const oldCount = oldSubjects.length + oldDecks.length + oldCards.length
  const deckName = (c: Card) => { const d = db.decks.find(x => x.id === c.deckId); return d && `${d.icon} ${d.name || tr('Unbenannt')}` }

  if (study) return <StudySession ids={study} onClose={() => setStudy(null)} />

  const createDeck = (resourceId?: string) => {
    const deck: Deck = { id: uid(), name: '', icon: '🗂️', resourceId, createdAt: new Date().toISOString() }
    add('decks', deck)
    nav(`/quiz/${deck.id}`)
  }
  const createSubject = () => ed.createSubject({ areaId: studyArea(db)?.id })

  const gallery = (items: typeof decks, withAdd: boolean) => (
    <div className="gallery">
      {items.map(({ deck, total, due }) => (
        <Link key={deck.id} to={`/quiz/${deck.id}`} className={`gallery-card deck-card ${drag?.id === deck.id ? 'dragging' : ''}`}
          draggable={false} onPointerDown={start(deck.id)}>
          <div className="area-icon">{deck.icon}</div>
          <div className="gc-title">{deck.name || tr('Unbenannt')}</div>
          <div className="muted small">
            {tr('{n} Karten', { n: total })}{due > 0 && <> · <span className="quiz-due">{tr('{n} fällig', { n: due })}</span></>}
          </div>
        </Link>
      ))}
      {withAdd && <button className="gallery-card add-card" onClick={() => createDeck()}>+ {tr('Neuer Stapel')}</button>}
    </div>
  )

  const subjectGroup = (r: Resource) => {
    const own = decks.filter(d => d.deck.resourceId === r.id)
    const ids = new Set(own.map(d => d.deck.id))
    const due = studyQueue(active.filter(c => ids.has(c.deckId)))
    const link = subjectLink(db, r)
    return (
      <div key={r.id} className={`subject-group drop-zone ${drag?.over === r.id ? 'over' : ''}`} data-drop={r.id}>
        <div className="subject-head">
          <h3 className="subject-name">{r.icon} {r.name || tr('Unbenannt')}</h3>
          {link && (
            <button className="chip subject-link" onClick={() => ed.open(link.kind, link.id)}>
              {link.kind === 'goal' ? <Target size={13} /> : <FolderKanban size={13} />}<span>{link.title || tr('Unbenannt')}</span>
            </button>
          )}
          <div className="subject-actions">
            {due.length > 0 && <button className="chip" onClick={() => setStudy(due.map(c => c.id))}><Play size={13} />{tr('Lernen')} ({due.length})</button>}
            <button className="chip" onClick={() => createDeck(r.id)}>+ {tr('Neuer Stapel')}</button>
            <button className="icon-btn" aria-label={tr('Fach archivieren')} title={tr('Fach archivieren')} onClick={() => patch('resources', r.id, { archived: true })}><Archive size={15} /></button>
            <button className="icon-btn" aria-label={tr('Fach bearbeiten')} title={tr('Fach bearbeiten')} onClick={() => ed.open('resource', r.id)}><Pencil size={15} /></button>
          </div>
        </div>
        {own.length > 0 ? gallery(own, false) : db.decks.length > 0 && <p className="drop-hint">{tr('Stapel hierher ziehen')}</p>}
      </div>
    )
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

      <Section title="Stapel" plain actions={<button className="chip" onClick={createSubject}>+ {tr('Neues Fach')}</button>}>
        {subjects.map(subjectGroup)}
        <div className={`drop-zone ${drag?.over === '' ? 'over' : ''}`} data-drop={subjects.length > 0 ? '' : undefined}>
          {subjects.length > 0 && <div className="subject-head"><h3 className="subject-name muted">{tr('Ohne Fach')}</h3></div>}
          {gallery(loose, true)}
        </div>
        {subjects.length > 0 && db.decks.length > 0 && <p className="hint">{tr('Stapel in ein Fach ziehen. Auf dem Handy dafür kurz gedrückt halten.')}</p>}
        {drag && <div className={`drop-zone archive-drop ${drag.over === ARCHIVE ? 'over' : ''}`} data-drop={ARCHIVE}><Archive size={16} />{tr('Hierher ziehen zum Archivieren')}</div>}
        {drag && dragged && <div className="drag-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>{dragged.icon} {dragged.name || tr('Unbenannt')}</div>}
      </Section>

      {flagged.length > 0 && (
        <Section title="Zum Bearbeiten gemerkt">
          <div className="card-rows">
            {flagged.map(c => <CardRow key={c.id} card={c} context={deckName(c)} />)}
          </div>
        </Section>
      )}

      {oldCount > 0 && (
        <Section title="Archiv" actions={<button className="chip" aria-expanded={showArchive} onClick={() => setShowArchive(s => !s)}>{showArchive ? tr('Ausblenden') : `${tr('Anzeigen')} (${oldCount})`}</button>}>
          {!showArchive ? <p className="hint">{tr('Archiviertes wird nicht mehr abgefragt. Der Lernstand bleibt erhalten.')}</p> : <>
            {(oldSubjects.length > 0 || oldDecks.length > 0) && (
              <div className="list">
                {oldSubjects.map(r => (
                  <div key={r.id} className="archive-item">
                    <div className="archive-row">
                      <button className="list-row" onClick={() => ed.open('resource', r.id)}><span>{r.icon} {r.name || tr('Unbenannt')}</span><span className="small muted">{tr('Fach')}</span></button>
                      <button className="chip" onClick={() => patch('resources', r.id, { archived: false })}><ArchiveRestore size={13} />{tr('Wiederherstellen')}</button>
                    </div>
                    {db.decks.filter(d => d.resourceId === r.id).map(d => (
                      <Link key={d.id} className="list-row archive-child" to={`/quiz/${d.id}`}><span>{d.icon} {d.name || tr('Unbenannt')}</span></Link>
                    ))}
                  </div>
                ))}
                {oldDecks.map(d => (
                  <div key={d.id} className="archive-row">
                    <Link className="list-row" to={`/quiz/${d.id}`}><span>{d.icon} {d.name || tr('Unbenannt')}</span><span className="small muted">{tr('{n} Karten', { n: summary(d).total })}</span></Link>
                    <button className="chip" onClick={() => patch('decks', d.id, { archived: false })}><ArchiveRestore size={13} />{tr('Wiederherstellen')}</button>
                  </div>
                ))}
              </div>
            )}
            {oldCards.length > 0 && <div className="card-rows">{oldCards.map(c => <CardRow key={c.id} card={c} context={deckName(c)} />)}</div>}
          </>}
        </Section>
      )}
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
  /** null: normale Karteikarte, sonst Multiple Choice */
  const [choices, setChoices] = useState<Choice[] | null>(null)
  const [bulk, setBulk] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const deck = db.decks.find(d => d.id === id)
  const cards = db.cards.filter(c => c.deckId === id)

  if (!deck) return <><PageHeader title="" /><Empty>Diesen Stapel gibt es nicht.</Empty><Link className="link" to="/quiz">{tr('Zurück zum Quiz')}</Link></>
  if (study) return <StudySession ids={study} onClose={() => setStudy(null)} onDone={() => { setStudy(null); nav('/quiz') }} />

  const subjectArchived = isSubjectArchived(db, deck.resourceId)
  const archived = isDeckArchived(db, deck)
  const current = cards.filter(c => !c.archived)
  const old = cards.filter(c => c.archived)
  const queue = archived ? [] : studyQueue(current)
  const draft = { front: front.trim(), back: back.trim(), choices: choices ? cleanChoices(choices) : undefined }
  // Eine einzige ausgefüllte Zeile darf nicht als normale Karte durchrutschen
  const canAdd = isComplete(draft) && (!choices || draft.choices!.length >= MIN_CHOICES)
  const addOne = () => {
    if (!canAdd) return
    add('cards', newCard(deck.id, draft.front, draft.back, draft.choices))
    setFront(''); setBack('')
    if (choices) setChoices(emptyChoices())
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
  const subjects = db.resources.filter(r => !r.archived || r.id === deck.resourceId)

  return (
    <>
      <BackLink to="/quiz" label={tr('Quiz')} />
      <header className="page-header">
        <input className="page-title page-title-input" value={deck.name} placeholder={tr('Name des Stapels')} autoFocus={!deck.name}
          aria-label={tr('Name des Stapels')} onChange={e => patch('decks', deck.id, { name: e.target.value })} />
        <div className="deck-meta">
          <select value={deck.resourceId || ''} aria-label={tr('Fach')} onChange={e => patch('decks', deck.id, { resourceId: e.target.value || undefined })}>
            <option value="">{tr('Ohne Fach')}</option>
            {subjects.map(r => <option key={r.id} value={r.id}>{r.icon} {r.name}</option>)}
          </select>
          <button className="btn" onClick={() => patch('decks', deck.id, { archived: !deck.archived })}>
            {deck.archived ? <><ArchiveRestore size={15} />{tr('Wiederherstellen')}</> : <><Archive size={15} />{tr('Stapel archivieren')}</>}
          </button>
          <button className="btn danger" onClick={removeDeck}><Trash2 size={15} />{tr('Stapel löschen')}</button>
        </div>
      </header>

      {archived && (
        <p className="hint" role="status">
          {subjectArchived ? tr('Das Fach dieses Stapels ist archiviert, deshalb wird er nicht abgefragt.') : tr('Dieser Stapel ist archiviert und wird nicht abgefragt.')}
          {subjectArchived && <> <button className="link" onClick={() => patch('resources', deck.resourceId!, { archived: false })}>{tr('Fach wiederherstellen')}</button></>}
        </p>
      )}

      {!archived && <Section title="Lernen" actions={queue.length > 0 && (
        <button className="btn primary" onClick={() => setStudy(queue.map(c => c.id))}><Play size={15} />{tr('Lernen')} ({queue.length})</button>
      )}>
        {queue.length > 0
          ? <p className="quiz-today"><strong>{queue.length}</strong> {queue.length === 1 ? tr('Karte ist heute dran.') : tr('Karten sind heute dran.')}</p>
          : <Empty>{cards.length ? 'Heute ist nichts fällig.' : 'Noch keine Karten. Füge unten die erste hinzu.'}</Empty>}
      </Section>}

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
            <div className="card-kind">
              <Segmented radio label={tr('Art der Karte')} value={choices ? 'choice' : 'text'}
                options={[{ value: 'text', label: tr('Karteikarte') }, { value: 'choice', label: tr('Multiple Choice') }]}
                onChange={v => setChoices(v === 'choice' ? emptyChoices() : null)} />
            </div>
            <label className="field-label">{tr('Frage')}<textarea ref={frontRef} rows={2} value={front} onChange={e => setFront(e.target.value)} /></label>
            {choices && <ChoiceEditor choices={choices} onChange={setChoices} />}
            <label className="field-label">{choices ? tr('Erklärung (optional)') : tr('Antwort')}<textarea rows={choices ? 2 : 4} value={back} onChange={e => setBack(e.target.value)} placeholder={choices ? '' : tr('Kernaussage zuerst. Leerzeile, dann Details als Liste.')} /></label>
            <p className="format-hint">{tr('Formatierung: **fett**, `Code`, „- “ für Aufzählungen, „1. “ für Reihenfolgen, ```mermaid für Diagramme')}</p>
            {front.includes('```mermaid') && <div className="card-preview"><div className="study-label">{tr('Vorschau')}</div><CardText text={front} /></div>}
            {back.trim() && <div className="card-preview"><div className="study-label">{tr('Vorschau')}</div><CardText text={back} /></div>}
            <div className="form-actions">
              <span className="muted small">{tr('Mit ⌘/Strg + Enter hinzufügen')}</span>
              <button className="btn primary" disabled={!canAdd} onClick={addOne}>{tr('Karte hinzufügen')}</button>
            </div>
          </div>
        )}
      </Section>

      <Section title="Karten">
        {current.length ? (
          <div className="card-rows">
            {current.map(c => <CardRow key={c.id} card={c} />)}
          </div>
        ) : <Empty>Keine Karten</Empty>}
      </Section>

      {old.length > 0 && (
        <Section title="Archivierte Karten">
          <div className="card-rows">
            {old.map(c => <CardRow key={c.id} card={c} />)}
          </div>
        </Section>
      )}
    </>
  )
}

/** Merken fürs spätere Bearbeiten; ein Mausklick gibt den Fokus ab, damit die Tastenkürzel weiter greifen */
function FlagButton({ card }: { card: Card }) {
  const { patch } = useStore()
  const label = card.flagged ? tr('Markierung entfernen') : tr('Zum Bearbeiten merken')
  return (
    <button className={`icon-btn flag-btn ${card.flagged ? 'on' : ''}`} aria-label={label} title={label} aria-pressed={!!card.flagged}
      onClick={e => { if (e.detail) e.currentTarget.blur(); patch('cards', card.id, { flagged: !card.flagged }) }}>
      <Bookmark size={15} fill={card.flagged ? 'currentColor' : 'none'} />
    </button>
  )
}

function ArchiveButton({ card }: { card: Card }) {
  const { patch } = useStore()
  const label = card.archived ? tr('Karte wiederherstellen') : tr('Karte archivieren')
  return (
    <button className="icon-btn" aria-label={label} title={label} onClick={() => patch('cards', card.id, { archived: !card.archived })}>
      {card.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
    </button>
  )
}

/** Eine Karte in einer Liste: formatiert, per Stift bearbeitbar */
function CardRow({ card: c, context }: { card: Card; context?: string }) {
  const { patch, update } = useStore()
  const [editing, setEditing] = useState(false)
  const open = editing || !isComplete(c)
  return (
    <div className="card-row">
      {open ? (
        <div className="card-edit">
          <AutoText minRows={1} value={c.front} onChange={front => { setEditing(true); patch('cards', c.id, { front }) }} placeholder={tr('Frage')} />
          {isChoice(c) && <ChoiceEditor choices={c.choices} onChange={choices => { setEditing(true); patch('cards', c.id, { choices }) }} />}
          <AutoText minRows={isChoice(c) ? 1 : 3} value={c.back} onChange={back => { setEditing(true); patch('cards', c.id, { back }) }} placeholder={isChoice(c) ? tr('Erklärung (optional)') : tr('Antwort')} />
        </div>
      ) : (
        <div className="card-view">
          {context && <div className="muted small">{context}</div>}
          <CardText text={c.front} className="card-question" />
          {isChoice(c) && <ChoiceList choices={c.choices} />}
          <CardText text={c.back} />
        </div>
      )}
      <div className="card-row-meta">
        {c.archived ? <span className="small muted">{tr('Archiviert')}</span>
          : <span className={`small ${isDue(c) ? 'quiz-due' : 'muted'}`}>{isNew(c) ? tr('Neu') : dueLabel(c.due)}</span>}
        <FlagButton card={c} />
        <ArchiveButton card={c} />
        <button className="icon-btn" aria-label={editing ? tr('Fertig') : tr('Karte bearbeiten')} onClick={() => {
          // Beim Fertigstellen leere Antwortzeilen entfernen, solange genug übrig bleiben
          if (editing && isChoice(c) && cleanChoices(c.choices).length >= MIN_CHOICES) patch('cards', c.id, { choices: cleanChoices(c.choices) })
          setEditing(!editing)
        }}>
          {editing ? <Check size={15} /> : <Pencil size={15} />}
        </button>
        <button className="icon-btn" aria-label={tr('Karte löschen')} onClick={() => update(d => { d.cards = d.cards.filter(x => x.id !== c.id) })}><Trash2 size={15} /></button>
      </div>
    </div>
  )
}

// ---------- Lernsitzung (Active Recall) ----------
const SILENT: VoiceNote = { busy: false, error: '' }

function StudySession({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone?: () => void }) {
  const { db, patch } = useStore()
  const [queue, setQueue] = useState(ids)
  const [revealed, setRevealed] = useState(false)
  const [answer, setAnswer] = useState('')
  // Zeitpunkt, zu dem die Karte erschien: Vorschau und Ergebnis rechnen damit dasselbe Intervall aus
  const [shown, setShown] = useState(() => new Date())
  const [stats, setStats] = useState({ done: 0, again: 0 })
  /** Entwurf, solange die aktuelle Karte bearbeitet wird; die Planung bleibt dabei unverändert */
  const [draft, setDraft] = useState<{ front: string; back: string; choices?: Choice[] } | null>(null)
  /** Angekreuzte Antworten (Positionen in `card.choices`) */
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  // Abschreiben über Groq, wenn angemeldet und ein Key mit Kontingent da ist
  const { auth } = useSync()
  const [voice, setVoice] = useState<Voice>({ groq: false, usedUp: false })
  useEffect(() => {
    if (auth) api.aiStatus().then(s => setVoice({ groq: s.transcribe, usedUp: s.voiceUsedUp })).catch(() => {})
  }, [auth])
  const [note, setNote] = useState<VoiceNote>(SILENT)
  /** Abgeschriebenes kommt verzögert: Es gilt nur für die Karte, bei der es gesprochen wurde */
  const round = useRef(shown)
  round.current = shown
  const forThisCard = <A,>(fn: (a: A) => void) => (a: A) => { if (round.current === shown) fn(a) }
  const total = ids.length
  // Gelöschte oder archivierte Karten (z. B. über einen Vorschlag des Assistenten) fallen aus der Warteschlange,
  // statt die Sitzung vorzeitig zu beenden
  const active = useMemo(() => activeCards(db), [db.cards, db.decks, db.resources])
  const live = useMemo(() => queue.filter(id => active.some(c => c.id === id)), [queue, active])
  useEffect(() => {
    if (live.length === queue.length) return
    if (live[0] !== queue[0]) { setRevealed(false); setAnswer(''); setSelected(new Set()); setNote(SILENT); setDraft(null); setShown(new Date()) }
    setQueue(live)
  }, [live, queue])
  const card = db.cards.find(c => c.id === live[0])
  const deck = db.decks.find(d => d.id === card?.deckId)
  const choices = card && isChoice(card) ? card.choices : null
  // Bei jedem Erscheinen neu gemischt
  const order = useMemo(() => shuffledOrder(choices?.length ?? 0), [card?.id, shown, choices?.length])
  const answeredRight = choices ? checkChoices(choices, selected).correct : null
  // Karte auf dem Bildschirm für Tutor und Assistent melden
  const ticked = choices ? [...selected].map(i => choices[i]?.text).filter(Boolean).join(' | ') : ''
  useEffect(() => {
    setStudyCard(card ? {
      id: card.id, deck: deck?.name ?? '', front: card.front, back: card.back,
      ...(choices && { choices: choices.map(c => ({ text: c.text, correct: c.correct })) }),
      revealed, answer: choices ? (ticked && `${tr('Angekreuzt')}: ${ticked}`) : answer,
    } : null)
  }, [card, deck?.name, choices, revealed, answer, ticked])
  useEffect(() => () => setStudyCard(null), [])
  const toggle = (i: number) => setSelected(s => { const next = new Set(s); if (!next.delete(i)) next.add(i); return next })

  const grade = (g: Grade) => {
    if (!card) return
    const { patch: next, minutes } = review(card, g, shown)
    patch('cards', card.id, next)
    // Kurze Lernschritte (bis LEARN_AHEAD Min.) kommen nach ein paar anderen Karten wieder; längere (z. B. „Schwer“
    // → 12 Std.) erst, wenn ihr Zeitpunkt erreicht ist, also in einer späteren Sitzung
    const again = minutes <= LEARN_AHEAD
    const gap = minutes <= 2 ? 3 : 6
    setQueue(q => again ? [...q.slice(1, 1 + gap), card.id, ...q.slice(1 + gap)] : q.slice(1))
    setStats(s => ({ done: s.done + (again ? 0 : 1), again: s.again + (g === 'again' ? 1 : 0) }))
    setRevealed(false); setAnswer(''); setSelected(new Set()); setNote(SILENT); setShown(new Date())
  }

  const startEdit = () => { if (card) setDraft({ front: card.front, back: card.back, choices: choices ?? undefined }) }
  const edited = draft && { front: draft.front.trim(), back: draft.back.trim(), ...(draft.choices && { choices: cleanChoices(draft.choices) }) }
  const canSave = !!edited && isComplete(edited) && (!draft?.choices || edited.choices!.length >= MIN_CHOICES)
  const saveEdit = () => {
    if (!card || !edited || !canSave) return
    patch('cards', card.id, edited)
    // Geänderte Antworten: Kreuze zeigen sonst auf die falschen Zeilen
    if (JSON.stringify(edited.choices) !== JSON.stringify(card.choices)) { setSelected(new Set()); setRevealed(false) }
    setDraft(null)
  }
  const toggleFlag = () => { if (card) patch('cards', card.id, { flagged: !card.flagged }) }

  const keys = { revealed, card, grade, editing: !!draft, startEdit, toggleFlag, order, toggle, answeredRight }
  const state = useRef(keys)
  state.current = keys
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
      const s = state.current
      // Im Assistenten (Tutor) gelten keine Lern-Kürzel
      if (el.closest?.('#ai-panel')) return
      // Beim Bearbeiten gelten keine Lern-Kürzel, Esc verwirft nur den Entwurf
      if (s.editing) { if (e.key === 'Escape') setDraft(null); return }
      if (e.key === 'Escape') return onClose()
      if (!s.card) return
      // Fokussierte Knöpfe reagieren selbst auf Enter und Leertaste
      if (el instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) return
      const plain = !typing && !e.metaKey && !e.ctrlKey && !e.altKey
      if (plain && e.key.toLowerCase() === 'e') { e.preventDefault(); return s.startEdit() }
      if (plain && e.key.toLowerCase() === 'm') return s.toggleFlag()
      if (!s.revealed) {
        if (plain && s.order[Number(e.key) - 1] !== undefined) return s.toggle(s.order[Number(e.key) - 1])
        if ((e.key === ' ' && !typing) || (e.key === 'Enter' && (!typing || e.metaKey || e.ctrlKey))) { e.preventDefault(); setRevealed(true) }
      } else if (!typing && e.key >= '1' && e.key <= '4') s.grade(GRADES[Number(e.key) - 1])
      else if (!typing && e.key === ' ') { e.preventDefault(); s.grade(s.answeredRight === false ? 'again' : 'good') }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  if (!card) {
    const next = active.filter(c => !isDue(c)).map(c => c.due).sort()[0]
    return (
      <div className="study study-done">
        <span className="done-mark" aria-hidden><Check size={34} strokeWidth={2.4} /></span>
        <h1 className="page-title">{tr('Geschafft')}</h1>
        <p className="lead">{tr('{n} Karten gelernt.', { n: stats.done })}{stats.again > 0 && ' ' + tr('{n} davon brauchten einen zweiten Anlauf.', { n: stats.again })}</p>
        {next && <p className="muted">{tr('Die nächste Karte ist {date} dran.', { date: dueLabel(next) || fmtDate(next) })}</p>}
        {active.some(c => c.flagged) && <Link className="link" to="/quiz" onClick={onClose}>{tr('Gemerkte Karten bearbeiten')}</Link>}
        <button className="btn primary" onClick={onDone ?? onClose}>{tr('Fertig')}</button>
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
      <div className="study-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={stats.done}><span style={{ transform: `scaleX(${stats.done / total})` }} /></div>

      <div className="study-card" key={card.id}>
        {draft ? (
          <div className="card-form" onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); saveEdit() } }}>
            <label className="field-label">{tr('Frage')}<textarea rows={2} value={draft.front} autoFocus onFocus={e => e.target.setSelectionRange(e.target.value.length, e.target.value.length)} onChange={e => setDraft({ ...draft, front: e.target.value })} /></label>
            {draft.choices && <ChoiceEditor choices={draft.choices} onChange={c => setDraft({ ...draft, choices: c })} />}
            <label className="field-label">{draft.choices ? tr('Erklärung (optional)') : tr('Antwort')}<textarea rows={draft.choices ? 3 : 8} value={draft.back} onChange={e => setDraft({ ...draft, back: e.target.value })} /></label>
            <p className="format-hint">{tr('Formatierung: **fett**, `Code`, „- “ für Aufzählungen, „1. “ für Reihenfolgen, ```mermaid für Diagramme')}</p>
            {`${draft.front}\n${draft.back}`.includes('```mermaid') && (
              <div className="card-preview"><div className="study-label">{tr('Vorschau')}</div><CardText text={draft.front} /><CardText text={draft.back} /></div>
            )}
            <div className="form-actions">
              <button className="btn" onClick={() => setDraft(null)}>{tr('Abbrechen')}</button>
              <button className="btn primary" disabled={!canSave} onClick={saveEdit}>{tr('Speichern')}</button>
            </div>
          </div>
        ) : (<>
          <div className="study-card-head">
            <div className="study-label">{tr('Frage')}</div>
            <div className="study-tools">
              {auth && (
                <button className="study-ai-btn" onClick={() => openAssistant('tutor')}><Sparkles size={14} strokeWidth={2} /><span>{tr('Tutor')}</span></button>
              )}
              <FlagButton card={card} />
              <ArchiveButton card={card} />
              <button className="icon-btn" aria-label={tr('Karte bearbeiten')} title={`${tr('Karte bearbeiten')} (E)`} onClick={startEdit}><Pencil size={15} /></button>
            </div>
          </div>
          <CardText text={card.front} className="study-question" />
          {choices ? (<>
            <ChoiceQuiz choices={choices} order={order} selected={selected} revealed={revealed} onToggle={toggle} onReveal={() => setRevealed(true)} />
            {revealed && card.back.trim() && <CardText text={card.back} className="choice-explain" />}
          </>) : !revealed ? (
            <>
              <AnswerField value={answer} onChange={forThisCard(setAnswer)} onReveal={() => setRevealed(true)}
                question={card.front} voice={voice} note={note} onNote={forThisCard(setNote)} onQuota={() => setVoice({ groq: false, usedUp: true })} />
            </>
          ) : (
            <>
              {(answer.trim() || note.busy || note.error) && (<>
                <div className="study-label">{tr('Deine Antwort')}</div>
                {answer.trim() && <div className="study-text study-mine">{answer}</div>}
                {note.busy && <p className="muted small" role="status">{tr('Schreibt ab …')}</p>}
                {note.error && <p className="small overdue" role="alert">{tr(note.error)}</p>}
              </>)}
              <div className="study-label study-label-answer">{tr('Antwort')}</div>
              <CardText text={card.back} className="study-back" />
            </>
          )}
        </>)}
      </div>

      {revealed && !draft && (
        <div className="grade-row" role="group" aria-label={tr('Wie gut wusstest du es?')}>
          {GRADES.map((g, i) => (
            <button key={g} className={`grade grade-${g} ${answeredRight !== null && g === (answeredRight ? 'good' : 'again') ? 'suggested' : ''}`} onClick={() => grade(g)}>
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
