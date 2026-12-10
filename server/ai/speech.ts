import { prisma } from '../db.js'
import { HttpError } from '../http.js'
import { priceOf, type Usage } from './usage.js'

/**
 * Vorlesen mit natürlicher Stimme. Erste Wahl: Google Cloud Text-to-Speech (Chirp 3 HD), schnell
 * und bis 1 Mio. Zeichen im Monat gratis. Sonst Gemini TTS (klingt ähnlich, braucht aber mehrere Sekunden).
 */

// ---------- Google Cloud Text-to-Speech (Chirp 3 HD) ----------
export const CLOUD_MODEL = 'chirp3-hd'
const cloudBase = () => process.env.GOOGLE_TTS_API_BASE || 'https://texttospeech.googleapis.com/v1'
/** Dieselben Stimmen wie bei Gemini; „Sulafat“ ist die warme */
export const cloudVoice = (lang: 'de' | 'en') => `${lang === 'en' ? 'en-US' : 'de-DE'}-Chirp3-HD-${process.env.AI_TTS_CLOUD_VOICE || 'Sulafat'}`
/** Google schenkt 1 Mio. Zeichen pro Monat; die App hört mit Abstand davor auf, damit nie etwas berechnet wird */
export const cloudFreeChars = () => {
  const v = Number(process.env.AI_TTS_FREE_CHARS)
  return Number.isFinite(v) && v > 0 ? v : 900_000
}
const startOfMonth = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d }
/** Vorgelesene Zeichen in diesem Monat (gezählt in inputTokens) */
export async function cloudCharsThisMonth(userId: string): Promise<number> {
  const r = await prisma.aiUsage.aggregate({ where: { userId, model: CLOUD_MODEL, createdAt: { gte: startOfMonth() } }, _sum: { inputTokens: true } })
  return r._sum.inputTokens ?? 0
}

export async function synthesizeCloud(text: string, key: string, lang: 'de' | 'en', signal?: AbortSignal): Promise<Buffer> {
  let res: Response
  try {
    res = await fetch(`${cloudBase()}/text:synthesize`, {
      method: 'POST',
      signal: signal ?? AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: lang === 'en' ? 'en-US' : 'de-DE', name: cloudVoice(lang) },
        audioConfig: { audioEncoding: 'MP3' },
      }),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new HttpError(502, 'Google Text-to-Speech ist nicht erreichbar')
  }
  const body = await res.json().catch(() => null) as { audioContent?: string; error?: { message?: string } } | null
  if (!res.ok || !body?.audioContent) {
    console.error('[ai/speak]', res.status, body?.error?.message ?? '')
    if (res.status === 429) throw new HttpError(429, 'Google Text-to-Speech ist gerade ausgelastet – bitte später erneut versuchen')
    if (res.status === 401 || res.status === 403) throw new HttpError(400, 'Dein Google-Cloud-Key wurde abgelehnt oder die Text-to-Speech API ist nicht aktiviert')
    throw new HttpError(502, `Fehler bei Google Text-to-Speech (${res.status})`)
  }
  return Buffer.from(body.audioContent, 'base64')
}

// ---------- Gemini TTS ----------
/**
 * Vorlesen mit natürlicher Stimme über Gemini TTS (Interactions API, wie gemini.ts).
 * Das Modell erkennt die Sprache selbst; zurück kommt eine fertige WAV-Datei (24 kHz, mono, 16 Bit).
 * Ohne Gemini-Key liest der Browser mit seiner eigenen Stimme vor.
 */
export const ttsModel = () => process.env.AI_TTS_MODEL || 'gemini-3.8-flash-lite-tts'
/** „Sulafat“ ist laut Google die warme Stimme */
export const ttsVoice = () => process.env.AI_TTS_VOICE || 'Sulafat'
const apiBase = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta'

/** Tutor-Antworten sind kurz; mehr wird nicht vorgelesen */
export const MAX_SPEECH_CHARS = 1500
/** 25 Audio-Tokens pro Sekunde, grob 15 Zeichen pro Sekunde gesprochen */
export const estimateSpeechMicros = (text: string, model = ttsModel()) => {
  const p = priceOf(model)
  return Math.ceil((text.length / 3) * p.input + (text.length / 15) * 25 * p.output)
}

interface Content { type: string; data?: string; mime_type?: string }
interface SpeechResponse {
  output_audio?: { data?: string }
  steps?: { type: string; content?: Content[] }[]
  usage?: { total_input_tokens?: number; total_output_tokens?: number }
  error?: { message?: string }
}

/** Markdown-Reste stören beim Sprechen */
export const speakable = (text: string) => text.replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim()

export async function synthesize(text: string, key: string, signal?: AbortSignal): Promise<{ audio: Buffer; usage: Usage; model: string }> {
  const model = ttsModel()
  let res: Response
  try {
    res = await fetch(`${apiBase()}/interactions`, {
      method: 'POST',
      signal: signal ?? AbortSignal.timeout(45_000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model,
        input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: 'warm, calm and friendly, like a patient tutor' }] }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: ttsVoice() }] },
      }),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new HttpError(502, 'Gemini ist nicht erreichbar')
  }
  const body = await res.json().catch(() => null) as SpeechResponse | null
  if (!res.ok || !body) {
    console.error('[ai/speak]', res.status, body?.error?.message ?? '')
    if (res.status === 429) throw new HttpError(429, 'Gemini ist gerade ausgelastet – bitte später erneut versuchen')
    if (res.status === 401 || res.status === 403) throw new HttpError(400, 'Dein Gemini-API-Key wurde abgelehnt – bitte in den Einstellungen prüfen')
    throw new HttpError(502, `Fehler bei Gemini (${res.status})`)
  }
  const data = body.output_audio?.data
    ?? body.steps?.filter(s => s.type === 'model_output').flatMap(s => s.content ?? []).find(c => c.type === 'audio')?.data
  const u = body.usage ?? {}
  const p = priceOf(model)
  const inputTokens = u.total_input_tokens ?? Math.ceil(text.length / 3)
  const outputTokens = u.total_output_tokens ?? Math.ceil((text.length / 15) * 25)
  const usage: Usage = { inputTokens, outputTokens, costMicros: Math.ceil(inputTokens * p.input + outputTokens * p.output) }
  if (!data) throw Object.assign(new HttpError(502, 'Gemini hat keine Audiodaten geliefert'), { usage, model })
  return { audio: Buffer.from(data, 'base64'), usage, model }
}
