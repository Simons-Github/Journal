import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react'
import { ArrowUp, Layers, LoaderCircle, Mic, Square, Volume2 } from 'lucide-react'
import { AiMessage, AiStatus, AiStudyCard, ApiError, api } from '../api'
import { getLang, t, useLang } from '../i18n'
import { today } from '../utils'
import { VoiceNote, useRecorder } from './useRecorder'
import { useDictation } from './useDictation'
import { appendDictation } from '../dictation'
import { Link } from 'react-router'
import { canSpeak, hush, loadVoices, speak, unlockSpeech, useNaturalPaused, useSpeaking } from './speech'

/** `spoken`: die Frage kam per Mikrofon – dann wird die Antwort gleich vorgelesen („Sprache rein, Sprache raus“) */
interface Item { id: string; role: 'user' | 'assistant'; text: string; error?: string; spoken?: boolean }

let nextId = 0
const newId = () => `t${++nextId}`

const SILENT: VoiceNote = { busy: false, error: '' }

/**
 * Tutor zur Karte, die gerade gelernt wird: Sprechen (oder tippen), Antwort lesen und auf Knopfdruck anhören.
 * Wer selbst spricht, bekommt die Antwort automatisch vorgelesen.
 * Vor dem Aufdecken gibt er nur Tipps. Der Verlauf gilt nur für diese Karte und wird nicht gespeichert.
 */
export function CardTutor({ card, status, visible, limitReached }: { card: AiStudyCard; status: AiStatus | null; visible: boolean; limitReached: boolean }) {
  const { lang } = useLang()
  const [items, setItems] = useState<Item[]>([])
  const [history, setHistory] = useState<AiMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<VoiceNote>(SILENT)
  const abort = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** Text im Eingabefeld stammt (teilweise) aus dem Diktat des Browsers */
  const dictated = useRef(false)
  const latest = useRef({ card, history, busy })
  latest.current = { card, history, busy }
  const quotaHit = useNaturalPaused()
  const speaking = useSpeaking()
  const voice = canSpeak()
  const natural = !!status?.speech
  useEffect(loadVoices, [])

  // Neue Karte: neues Gespräch
  useEffect(() => {
    abort.current?.abort(); hush()
    setItems([]); setHistory([]); setInput(''); setNote(SILENT); setBusy(false); dictated.current = false
  }, [card.id])
  useEffect(() => { if (!visible) hush() }, [visible])
  useEffect(() => () => { abort.current?.abort(); hush() }, [])
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight }, [items])

  const patchLast = (fn: (it: Item) => Item) => setItems(xs => xs.map((it, i) => (i === xs.length - 1 ? fn(it) : it)))

  async function send(raw: string, spoken = false) {
    const text = raw.trim()
    const { card: c, history: h, busy: b } = latest.current
    if (!text || b || limitReached) return
    hush()
    setInput('')
    dictated.current = false
    setBusy(true)
    const answerId = newId()
    setItems(xs => [...xs, { id: newId(), role: 'user', text, spoken }, { id: answerId, role: 'assistant', text: '' }])
    const ctrl = new AbortController()
    abort.current = ctrl
    let reply = ''
    try {
      await api.aiChat({ history: h, text, lang, today: today(), mode: 'tutor', card: c }, e => {
        if (ctrl.signal.aborted) return
        if (e.t === 'text') { reply += e.v; patchLast(it => ({ ...it, text: it.text + e.v })) }
        else if (e.t === 'done') {
          setHistory([...h, ...e.messages])
          if (!reply.trim()) patchLast(it => ({ ...it, error: t('Keine Antwort erhalten – bitte noch einmal versuchen.') }))
          else if (spoken && voice) void speak(reply, natural, answerId)
        }
        else if (e.t === 'error') patchLast(it => ({ ...it, error: t(e.error) }))
      }, ctrl.signal)
    } catch (e) {
      if (!ctrl.signal.aborted) patchLast(it => ({ ...it, error: e instanceof ApiError ? t(e.message) : t('Unbekannter Fehler') }))
    } finally {
      if (abort.current === ctrl) { setBusy(false); abort.current = null }
    }
  }

  // Sprache: über Groq abschreiben und direkt senden; ohne Groq das Diktat des Browsers ins Eingabefeld
  const recorder = useRecorder({
    context: card.front.replace(/```[\s\S]*?```/g, '').trim().slice(0, 500),
    onText: text => { if (text.trim()) void send(text, true) },
    onNote: setNote,
    onQuota: () => {},
  })
  const dictation = useDictation(text => { dictated.current = true; setInput(a => appendDictation(a, text, getLang())) })
  const remote = !!status?.transcribe && recorder.supported
  const micSupported = remote || dictation.supported
  const listening = remote ? recorder.listening : dictation.listening
  const transcribing = remote && note.busy
  const micError = remote ? note.error : dictation.error
  const toggleMic = () => {
    // Die Antwort wird nach der Aufnahme vorgelesen: hier, beim Tippen, die Wiedergabe freischalten (iOS)
    unlockSpeech()
    hush()
    if (remote) void recorder.toggle()
    else dictation.toggle()
  }

  const sendInput = () => {
    const spoken = dictated.current
    if (spoken) unlockSpeech()
    void send(input, spoken)
  }
  const submit = (e: FormEvent) => { e.preventDefault(); sendInput() }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendInput() }
  }
  const listen = (it: Item) => {
    if (speaking?.id === it.id) return hush()
    unlockSpeech()
    void speak(it.text, natural, it.id)
  }

  const quick = card.revealed
    ? ['Erklär mir die Antwort', 'Gib mir ein Beispiel']
    : ['Gib mir einen Tipp', 'Noch ein Tipp, bitte']
  const micLabel = listening ? t('Aufnahme beenden') : t('Sprechen')
  const preview = card.front.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim()

  return (
    <>
      <div className="ai-list tutor-list" ref={listRef} aria-live="polite">
        <div className="tutor-card-chip" title={preview}><Layers size={13} strokeWidth={2} /><span>{preview || t('Diese Karte')}</span></div>
        {items.length === 0 && (
          <div className="ai-intro">
            <p>{card.revealed
              ? t('Frag nach, was an der Antwort unklar ist – ich erkläre es dir.')
              : t('Du kommst nicht drauf? Ich gebe dir Tipps, ohne die Antwort zu verraten.')}</p>
            {status?.provider === 'groq' && <p className="muted small">{t('Hier antwortet ein offenes Modell über Groq. Die Karte und deine Fragen gehen an Groq.')}</p>}
            {natural && voice && !quotaHit && <p className="muted small">{t(status?.speechProvider === 'gemini' ? 'Vorgelesen wird mit einer natürlichen Stimme von Google Gemini; die Antworten gehen dafür an Google (mit Gratis-Key darf Google sie zur Verbesserung nutzen).' : 'Vorgelesen wird mit einer natürlichen Stimme von Google; die Antworten gehen dafür an Google.')}{status?.speechProvider === 'gemini' && <> <Link className="link" to="/einstellungen#ki">{t('Schneller vorlesen: Google-Cloud-Key hinterlegen')}</Link></>}</p>}
            {natural && voice && quotaHit && <p className="muted small">{t('Das Kontingent für die natürliche Stimme ist gerade aufgebraucht – vorgelesen wird vorerst mit der Stimme des Geräts.')}</p>}
            {status && !natural && voice && <p className="small"><Link className="link" to="/einstellungen#ki">{t('Natürlichere Stimme: Google-Cloud-Key hinterlegen')}</Link></p>}
          </div>
        )}
        {items.map((it, i) => (
          <div key={it.id} className={`ai-msg ${it.role}`}>
            {it.text && <div className="ai-bubble">{it.spoken && <Mic size={12} className="tutor-spoken" aria-label={t('Gesprochen')} />}{it.text.trim()}</div>}
            {it.role === 'assistant' && it.text && voice && !(busy && i === items.length - 1) && (() => {
              const phase = speaking?.id === it.id ? speaking.phase : null
              return (
                <button type="button" className={`tutor-listen ${phase ? 'on' : ''}`} onClick={() => listen(it)} aria-pressed={!!phase}>
                  {phase === 'loading' ? <LoaderCircle size={13} className="spin" /> : phase === 'playing' ? <span className="tutor-bars" aria-hidden="true"><i /><i /><i /></span> : <Volume2 size={14} />}
                  <span>{phase ? t('Stopp') : t('Anhören')}</span>
                </button>
              )
            })()}
            {it.error && <div className="ai-error" role="alert">{it.error}</div>}
          </div>
        ))}
        {busy && !items[items.length - 1]?.text && <div className="ai-doing"><span className="ai-dot tutor-dot" />{t('Denke nach …')}</div>}
      </div>

      <div className="tutor-foot">
        <div className="tutor-quick">
          {quick.map(q => <button key={q} className="ai-suggestion" disabled={busy || limitReached} onClick={() => send(t(q))}>{t(q)}</button>)}
        </div>
        {micSupported && (
          <div className="tutor-mic-row">
            <button type="button" className={`tutor-mic ${listening ? 'on' : ''}`} onClick={toggleMic} disabled={transcribing || busy || limitReached}
              aria-label={micLabel} title={micLabel} aria-pressed={listening}>
              {transcribing ? <LoaderCircle size={24} className="spin" /> : listening ? <Square size={20} fill="currentColor" /> : <Mic size={26} />}
            </button>
            <span className="muted small" aria-live="polite">
              {transcribing ? t('Schreibt ab …') : listening ? t('Hört zu … tippe zum Senden') : busy ? t('Denke nach …') : t('Tippen zum Sprechen')}
            </span>
          </div>
        )}
        {micError && <p className="small overdue tutor-note" role="alert">{t(micError)}</p>}
        {dictation.interim && !remote && <p className="dictation-interim tutor-note">{dictation.interim}</p>}
        <form className="ai-input tutor-input" onSubmit={submit}>
          <textarea rows={1} value={input} onChange={e => setInput(e.target.value)} onKeyDown={onKey} maxLength={4000} disabled={limitReached}
            placeholder={limitReached ? t('Tageslimit erreicht – morgen geht es weiter') : t('Frage zur Karte …')} />
          {busy ? (
            <button type="button" className="ai-send tutor-send" onClick={() => abort.current?.abort()} aria-label={t('Stoppen')}><Square size={14} fill="currentColor" /></button>
          ) : (
            <button type="submit" className="ai-send tutor-send" disabled={!input.trim() || limitReached} aria-label={t('Senden')}><ArrowUp size={18} strokeWidth={2.2} /></button>
          )}
        </form>
      </div>
    </>
  )
}
