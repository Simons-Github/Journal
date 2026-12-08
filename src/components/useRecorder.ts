import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { getLang } from '../i18n'

/** Chrome und Firefox nehmen webm auf, Safari mp4 */
const TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg']
/** Wie MAX_SECONDS auf dem Server */
const MAX_MS = 120_000

const supportedType = () => typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia
  ? undefined
  : TYPES.find(t => MediaRecorder.isTypeSupported(t))

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

export interface VoiceNote { busy: boolean; error: string }
interface Options {
  /** Die Frage der Karte, damit Fachbegriffe eher richtig geschrieben werden */
  context: string
  onText: (text: string) => void
  /** Liegt außerhalb, damit die Anzeige das Aufdecken übersteht */
  onNote: (note: VoiceNote) => void
  /** Gratis-Kontingent aufgebraucht */
  onQuota: () => void
}

/**
 * Aufnahme fürs Abschreiben über Groq. Verschwindet die Komponente während der Aufnahme
 * (Antwort aufgedeckt), wird trotzdem abgeschrieben.
 */
export function useRecorder(options: Options) {
  const [listening, setListening] = useState(false)
  const rec = useRef<MediaRecorder | null>(null)
  const starting = useRef(false)
  const alive = useRef(true)
  const latest = useRef(options)
  latest.current = options

  const stop = () => { if (rec.current?.state === 'recording') rec.current.stop() }
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; stop() }
  }, [])

  const send = async (blob: Blob, type: string) => {
    latest.current.onNote({ busy: true, error: '' })
    try {
      const { text } = await api.aiTranscribe({ audio: await base64(blob), type, lang: getLang(), context: latest.current.context || undefined })
      latest.current.onText(text)
      latest.current.onNote({ busy: false, error: text ? '' : 'Ich habe nichts verstanden.' })
    } catch (e) {
      const quota = e instanceof ApiError && e.body?.code === 'quota'
      latest.current.onNote({ busy: false, error: e instanceof ApiError ? e.message : 'Die Spracherkennung hat nicht geklappt.' })
      if (quota) latest.current.onQuota()
    }
  }

  const toggle = async () => {
    if (rec.current) return stop()
    const type = supportedType()
    if (!type || starting.current) return
    starting.current = true
    latest.current.onNote({ busy: false, error: '' })
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const release = () => stream.getTracks().forEach(t => t.stop())
      if (!alive.current) return release()
      const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 })
      const chunks: Blob[] = []
      const since = Date.now()
      const limit = setTimeout(stop, MAX_MS)
      recorder.ondataavailable = e => { chunks.push(e.data) }
      recorder.onstop = () => {
        clearTimeout(limit)
        release()
        rec.current = null
        setListening(false)
        // Ein versehentlicher Doppelklick soll kein Kontingent kosten
        if (Date.now() - since > 500) void send(new Blob(chunks, { type }), type)
      }
      recorder.start()
      rec.current = recorder
      setListening(true)
    } catch (e) {
      const name = (e as Error).name
      latest.current.onNote({
        busy: false,
        error: name === 'NotAllowedError' ? 'Kein Zugriff aufs Mikrofon. Erlaube ihn in den Einstellungen deines Browsers.'
          : name === 'NotFoundError' ? 'Kein Mikrofon gefunden.' : 'Die Spracherkennung hat nicht geklappt.',
      })
    } finally {
      starting.current = false
    }
  }

  return { supported: !!supportedType(), listening, toggle }
}
