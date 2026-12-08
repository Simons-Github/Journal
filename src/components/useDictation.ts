import { useEffect, useRef, useState } from 'react'
import { locale } from '../i18n'

/** Der Teil der Web Speech API, den wir nutzen (fehlt in den DOM-Typen) */
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

const ctor = () => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

const FAILED = 'Die Spracherkennung hat nicht geklappt.'
const ERRORS: Record<string, string> = {
  'not-allowed': 'Kein Zugriff aufs Mikrofon. Erlaube ihn in den Einstellungen deines Browsers.',
  'service-not-allowed': 'Kein Zugriff aufs Mikrofon. Erlaube ihn in den Einstellungen deines Browsers.',
  'audio-capture': 'Kein Mikrofon gefunden.',
  'network': 'Die Spracherkennung ist gerade nicht erreichbar.',
}

/**
 * Diktat über die Spracherkennung des Browsers. `onText` bekommt jedes fertig erkannte Stück,
 * `interim` ist das noch Unfertige. Beim Verschwinden der Komponente wird nichts davon verschluckt.
 */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const rec = useRef<Recognition | null>(null)
  const pending = useRef('')
  const emit = useRef(onText)
  emit.current = onText

  /** Gibt das Unfertige ab und löst die Erkennung */
  const release = () => {
    const r = rec.current
    if (r) r.onresult = r.onerror = r.onend = null
    rec.current = null
    if (pending.current) emit.current(pending.current)
    pending.current = ''
  }

  useEffect(() => () => {
    const r = rec.current
    release()
    r?.abort()
  }, [])

  const toggle = () => {
    // stop() liefert die letzten Wörter noch nach, danach folgt onend
    if (rec.current) return rec.current.stop()
    const Ctor = ctor()
    if (!Ctor) return
    const r = new Ctor()
    r.lang = locale()
    r.continuous = true
    r.interimResults = true
    r.onresult = e => {
      let open = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i][0].transcript
        if (e.results[i].isFinal) emit.current(text)
        else open += text
      }
      pending.current = open
      setInterim(open)
    }
    // Stille und eigener Abbruch sind keine Fehler
    r.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') setError(ERRORS[e.error] ?? FAILED) }
    r.onend = () => { release(); setListening(false); setInterim('') }
    setError('')
    try {
      r.start()
    } catch {
      return setError(FAILED)
    }
    rec.current = r
    setListening(true)
  }

  return { supported: !!ctor(), listening, interim, error, toggle }
}
