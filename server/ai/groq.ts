import { prisma } from '../db.js'
import { HttpError } from '../http.js'

/**
 * Spracheingabe über Groq (Whisper). Mit dem Server-Key gilt eine harte Grenze für alle Nutzer zusammen,
 * die unter dem Gratis-Kontingent bleibt. Dass nie etwas berechnet wird, sichert zusätzlich nur der
 * Free-Plan des Groq-Kontos (ohne Zahlungsmittel).
 */
export const apiBase = () => process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1'
const MODEL = 'whisper-large-v3-turbo'

/** Länger nimmt der Browser nicht auf */
export const MAX_SECONDS = 120
/** 3 MB Ton sind als Base64 noch unter dem Body-Limit von Vercel (4,5 MB) */
export const MAX_AUDIO_BYTES = 3_000_000
/** Groq rechnet jede Anfrage mit mindestens 10 Sekunden an */
const MIN_SECONDS = 10
/** Eigene Grenzen für den Server-Key, mit Abstand unter dem Free-Plan (7.200 s/h, 28.800 s und 2.000 Anfragen pro Tag) */
export const SHARED_LIMITS = [
  { ms: 3600_000, seconds: 6_000, requests: Infinity },
  { ms: 24 * 3600_000, seconds: 25_000, requests: 1_800 },
]
/** Kennzeichen in `ai_usage`: inputTokens = angerechnete Sekunden, Kosten 0 (zählt nicht ins Tageslimit) */
export const SHARED_MODEL = 'groq-shared'

const EXHAUSTED = 'Das Gratis-Kontingent für die Spracheingabe ist gerade aufgebraucht – mit deinem eigenen Groq-Key (Einstellungen) geht es weiter'
const exhausted = () => new HttpError(429, EXHAUSTED, { code: 'quota' })

async function used(ms: number) {
  const r = await prisma.aiUsage.aggregate({
    where: { model: SHARED_MODEL, createdAt: { gt: new Date(Date.now() - ms) } },
    _sum: { inputTokens: true }, _count: true,
  })
  return { seconds: r._sum.inputTokens ?? 0, requests: r._count }
}

async function overLimit(extraSeconds: number, extraRequests: number): Promise<boolean> {
  for (const limit of SHARED_LIMITS) {
    const u = await used(limit.ms)
    if (u.seconds + extraSeconds > limit.seconds || u.requests + extraRequests > limit.requests) return true
  }
  return false
}

/** Passt noch eine volle Aufnahme ins Kontingent? */
export const sharedAvailable = async () => !(await overLimit(MAX_SECONDS, 1))

/**
 * Erst eintragen, dann prüfen: So können gleichzeitige Anfragen die Grenze nicht gemeinsam überschreiten.
 * Vorgemerkt wird die längste mögliche Aufnahme; danach zählt die echte Länge.
 */
async function reserve(userId: string): Promise<string> {
  const row = await prisma.aiUsage.create({ data: { userId, model: SHARED_MODEL, inputTokens: MAX_SECONDS, outputTokens: 0, costMicros: 0 } })
  if (await overLimit(0, 0)) {
    await prisma.aiUsage.delete({ where: { id: row.id } })
    throw exhausted()
  }
  return row.id
}

const settle = (id: string, seconds: number) =>
  prisma.aiUsage.update({ where: { id }, data: { inputTokens: Math.max(MIN_SECONDS, Math.ceil(seconds)) } })

const EXTENSIONS: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' }
export const AUDIO_TYPES = Object.keys(EXTENSIONS)

interface Transcript {
  text?: string
  duration?: number
  segments?: { text: string; end?: number; no_speech_prob?: number; avg_logprob?: number }[]
}

/** Bei Stille erfindet Whisper Sätze („Untertitel im Auftrag des ZDF …“): solche Abschnitte fallen weg */
export function spokenText(t: Transcript): string {
  if (!t.segments) return (t.text ?? '').trim()
  return t.segments
    .filter(s => !((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.4))
    .map(s => s.text).join('').trim()
}

export interface Recording { audio: Buffer; type: string; lang: 'de' | 'en'; context?: string }

export async function transcribe(rec: Recording, auth: { key: string; shared: boolean; userId: string }): Promise<string> {
  const reservation = auth.shared ? await reserve(auth.userId) : null
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(rec.audio)], { type: rec.type }), `antwort.${EXTENSIONS[rec.type]}`)
  form.set('model', MODEL)
  form.set('language', rec.lang)
  form.set('response_format', 'verbose_json')
  form.set('temperature', '0')
  // Die Frage als Kontext: Fachbegriffe werden so eher richtig geschrieben
  if (rec.context) form.set('prompt', rec.context)

  let res: Response
  try {
    res = await fetch(`${apiBase()}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${auth.key}` }, body: form, signal: AbortSignal.timeout(60_000) })
  } catch {
    // Unklar, ob Groq die Aufnahme schon verarbeitet hat: die Vormerkung bleibt voll stehen
    throw new HttpError(502, 'Groq ist nicht erreichbar')
  }
  const body = await res.json().catch(() => null) as Transcript | null
  if (!res.ok || !body) {
    if (reservation) await settle(reservation, res.ok ? MAX_SECONDS : MIN_SECONDS)
    console.error('[ai/groq]', res.status)
    if (res.status === 429) {
      // Kurze Wartezeit: nur die Grenze pro Minute, nicht das Kontingent des Tages
      if (Number(res.headers.get('retry-after') ?? Infinity) <= 60) throw new HttpError(429, 'Groq ist gerade ausgelastet – bitte gleich noch einmal versuchen')
      throw exhausted()
    }
    if (res.status === 401 || res.status === 403) {
      throw new HttpError(502, auth.shared ? 'Die Spracheingabe über Groq ist gerade nicht eingerichtet' : 'Dein Groq-API-Key wurde abgelehnt – bitte in den Einstellungen prüfen')
    }
    throw new HttpError(502, 'Groq konnte die Aufnahme nicht verarbeiten')
  }
  if (reservation) await settle(reservation, body.duration ?? body.segments?.at(-1)?.end ?? MAX_SECONDS)
  return spokenText(body)
}
