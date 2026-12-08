import { Dispatch, SetStateAction, useLayoutEffect, useRef } from 'react'
import { LoaderCircle, Mic, Square } from 'lucide-react'
import { Link } from 'react-router'
import { appendDictation, cleanDictation } from '../dictation'
import { getLang, t as tr } from '../i18n'
import { AutoText } from './ui'
import { useDictation } from './useDictation'
import { VoiceNote, useRecorder } from './useRecorder'

export interface Voice {
  /** Über Groq abschreiben (sonst Diktat des Browsers) */
  groq: boolean
  /** Gratis-Kontingent des Servers aufgebraucht */
  usedUp: boolean
}

interface Props {
  value: string
  onChange: Dispatch<SetStateAction<string>>
  onReveal: () => void
  /** Frage der Karte, als Kontext fürs Abschreiben */
  question: string
  voice: Voice
  note: VoiceNote
  onNote: (note: VoiceNote) => void
  onQuota: () => void
}

/** Antwortfeld der Lernsitzung: wächst mit dem Text, auf Wunsch per Sprache */
export function AnswerField({ value, onChange, onReveal, question, voice, note, onNote, onQuota }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(false)
  const append = (text: string) => onChange(a => {
    const next = appendDictation(a, text, getLang())
    if (next !== a) follow.current = true
    return next
  })
  // Diktiertes landet am Ende: dorthin mitscrollen
  useLayoutEffect(() => {
    const el = box.current?.querySelector('textarea')
    if (follow.current && el) el.scrollTop = el.scrollHeight
    follow.current = false
  }, [value])
  const browser = useDictation(append)
  const recorder = useRecorder({ context: question.replace(/```[\s\S]*?```/g, '').trim().slice(0, 500), onText: append, onNote, onQuota })
  // Ein laufendes Diktat wechselt nicht mitten drin den Weg
  const remote = recorder.listening || (voice.groq && recorder.supported && !browser.listening)
  const supported = remote || browser.supported
  const listening = remote ? recorder.listening : browser.listening
  const busy = remote && note.busy
  const error = browser.error || note.error
  const label = listening ? tr('Diktat beenden') : tr('Diktieren')
  return (
    <div className="study-write" ref={box}>
      <AutoText className="study-answer" minRows={2} value={value} onChange={onChange} autoFocus label={tr('Deine Antwort')}
        placeholder={supported ? tr('Schreib oder sprich deine Antwort (optional) …') : tr('Schreib deine Antwort (optional) …')} />
      {browser.interim && <p className="dictation-interim" aria-hidden ref={el => { if (el) el.scrollTop = el.scrollHeight }}>{cleanDictation(browser.interim, getLang()).replace(/^\n+/, '')}</p>}
      <div className="study-actions">
        {supported && (<>
          {/* mousedown abfangen: der Fokus (und am Handy die Tastatur) bleibt im Feld */}
          <button type="button" className={`mic-btn ${listening ? 'on' : ''}`} aria-label={label} title={label} aria-pressed={listening} disabled={busy}
            onMouseDown={e => e.preventDefault()} onClick={remote ? recorder.toggle : browser.toggle}>
            {busy ? <LoaderCircle size={18} className="spin" /> : listening ? <Square size={15} fill="currentColor" /> : <Mic size={18} />}
          </button>
          <span className="mic-label muted small" aria-live="polite">{busy ? tr('Schreibt ab …') : listening ? tr('Hört zu …') : tr('Diktieren')}</span>
        </>)}
        <button className="btn primary study-reveal" onClick={onReveal}>{tr('Antwort zeigen')} <kbd>⌘↵</kbd></button>
      </div>
      {error ? <p className="dictation-note small overdue" role="alert">{tr(error)}</p> : listening && (
        <p className="dictation-note muted small">
          {remote && <>{tr('Der Text erscheint, wenn du die Aufnahme beendest. Der Ton wird dafür an Groq geschickt.')} </>}
          {tr('Befehle: „neue Zeile“, „neuer Absatz“, „Stichpunkt“')}
        </p>
      )}
      {voice.usedUp && !error && (
        <p className="dictation-note muted small">
          {tr('Das Gratis-Kontingent ist aufgebraucht, das Mikrofon nutzt jetzt das Browser-Diktat.')}{' '}
          <Link className="link" to="/einstellungen#ki">{tr('Eigenen Key hinterlegen')}</Link>
        </p>
      )}
    </div>
  )
}
