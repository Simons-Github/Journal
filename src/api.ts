import type { Course } from './course'

/** API läuft im selben Vercel-Projekt unter /api (lokal per Vite-Proxy) */
export const API_URL: string = import.meta.env.VITE_API_URL || '/api'

export class ApiError extends Error {
  constructor(message: string, public status: number, public body?: Record<string, unknown>) { super(message) }
}

export interface RemoteWorkspace { data: Record<string, unknown>; version: number; updatedAt: string }
export interface TokenInfo { id: string; name: string; last4: string; createdAt: string; lastUsedAt: string | null }
export interface VersionInfo { id: string; version: number; reason: string; createdAt: string; bytes: number; tasks: number; notes: number }

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(API_URL + path, {
      credentials: 'include',
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    })
  } catch {
    throw new ApiError('Server nicht erreichbar', 0)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(body?.error || `Fehler ${res.status}`, res.status, body ?? undefined)
  return body as T
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const api = {
  me: () => request<{ email: string }>('/auth/me'),
  login: (email: string, password: string) => request<{ email: string }>('/auth/login', json('POST', { email, password })),
  register: (email: string, password: string) => request<{ email: string }>('/auth/register', json('POST', { email, password })),
  logout: () => request<{ ok: true }>('/auth/logout', json('POST', {})),
  changePassword: (current: string, next: string) => request<{ ok: true }>('/auth/password', json('POST', { current, next })),
  deleteAccount: (password: string) => request<{ ok: true }>('/auth/account', json('DELETE', { password })),

  tokens: () => request<TokenInfo[]>('/auth/tokens'),
  createToken: (name: string) => request<TokenInfo & { token: string }>('/auth/tokens', json('POST', { name })),
  revokeToken: (id: string) => request<{ ok: true }>(`/auth/tokens/${id}`, json('DELETE', {})),
  hubLinkCode: (state: string) => request<{ redirect: string }>('/hub/link-code', json('POST', { state })),
  hubLoginStatus: () => request<{ enabled: boolean; linked: boolean }>('/auth/hub/status'),

  getWorkspace: () => request<RemoteWorkspace | null>('/workspace'),
  putWorkspace: (data: unknown, baseVersion: number, opts: { force?: boolean; snapshot?: string } = {}) =>
    request<RemoteWorkspace>('/workspace', json('PUT', { data, baseVersion, ...opts })),
  versions: () => request<VersionInfo[]>('/workspace/versions'),
  restore: (id: string) => request<RemoteWorkspace>('/workspace/restore', json('POST', { id })),

  aiStatus: () => request<AiStatus>('/ai/status'),
  aiTranscribe: (body: { audio: string; type: string; lang: string; context?: string }) => request<{ text: string }>('/ai/transcribe', json('POST', body)),
  aiChat,
  aiSpeak,
  aiCourse,
  aiKeys: () => request<AiKeys>('/ai/keys'),
  aiSaveKey: (provider: AiProvider, key: string) => request<AiKeys>(`/ai/keys/${provider}`, json('PUT', { key })),
  aiDeleteKey: (provider: AiProvider) => request<AiKeys>(`/ai/keys/${provider}`, json('DELETE', {})),
  aiSetBudget: (usd: number | null) => request<AiKeys>('/ai/budget', json('PUT', { usd })),
  aiFetchCourse: (url: string) => request<FetchedCourse>('/ai/fetch-course', json('POST', { url })),

  /** Beim Schließen des Tabs: Request überlebt das Entladen der Seite (max. 64 KB) */
  putKeepalive: (data: unknown, baseVersion: number) => {
    const body = JSON.stringify({ data, baseVersion })
    if (body.length > 60000) return
    fetch(API_URL + '/workspace', {
      method: 'PUT', keepalive: true, credentials: 'include', body,
      headers: { 'Content-Type': 'application/json' },
    }).catch(() => {})
  },
}

// ---------- KI-Assistent ----------
export interface AiStatus {
  enabled: boolean; model: string; usedUsd: number; budgetUsd: number
  /** Kurs-Import: YouTube-Videos (Gemini) und Playlists (YouTube Data API) eingerichtet? */
  video: boolean; playlists: boolean
  /** Wer im Chat antwortet */
  provider: 'anthropic' | 'groq'
  /** Kurs-Import aus Dateien, Text und Links möglich (braucht Claude) */
  course: boolean
  /** Spracheingabe über Groq möglich? */
  transcribe: boolean
  /** Gratis-Kontingent des Servers aufgebraucht und kein eigener Key */
  voiceUsedUp: boolean
  /** Vorlesen mit natürlicher Stimme (Gemini) möglich? */
  speech?: boolean
  /** Welche natürliche Stimme vorliest */
  speechProvider?: 'google' | 'gemini' | null
}
export type AiProvider = 'anthropic' | 'gemini' | 'youtube' | 'groq' | 'gcloud'
export interface AiKeys {
  keys: { provider: AiProvider; last4: string; updatedAt: string }[]
  serverKeys: AiProvider[]
  budgetUsd: number | null
  defaultBudgetUsd: number
  budgetRange: { min: number; max: number }
}
export type FetchedCourse =
  | { kind: 'text'; text: string; pages: { url: string; title: string; chars: number }[] }
  | { kind: 'video'; url: string; title: string; seconds: number | null; maxSeconds: number }
/** Nachricht im Format der Claude-API; der Browser speichert sie nur und schickt sie unverändert zurück */
export interface AiMessage { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] }
/** Quelle einer Antwort; bei 'web' ist die id die Adresse der Seite */
export interface AiSource { kind: 'note' | 'book' | 'fog' | 'task' | 'project' | 'web'; id: string; title: string }
export interface AiProposal {
  id: string
  project: { id: string; name: string } | { newName: string } | null
  tasks: { title: string; due?: string; priority: '' | 'Hoch' | 'Mittel' | 'Gering' }[]
}
/** Vorschlag für Karteikarten: ändern, neu anlegen, löschen – gespeichert wird erst beim Übernehmen */
export interface AiCardProposal {
  id: string
  edits: { cardId: string; front?: string; back?: string }[]
  create: { deckId: string; front: string; back: string }[]
  remove: string[]
}
/** Karte, die in der Lernsitzung gerade zu sehen ist (für Tutor und Assistent) */
export interface AiStudyCard {
  id: string; deck: string; front: string; back: string
  choices?: { text: string; correct: boolean }[]
  revealed: boolean
  answer?: string
}
export type AiEvent =
  | { t: 'text'; v: string }
  | { t: 'tool'; name: string; input: Record<string, unknown> }
  | { t: 'sources'; items: AiSource[] }
  | { t: 'proposal'; proposal: AiProposal }
  | { t: 'cards'; proposal: AiCardProposal }
  | { t: 'import'; url: string }
  | { t: 'done'; messages: AiMessage[]; stop: string | null }
  | { t: 'error'; error: string }

/** POST mit Antwort als Ereignis-Strom: eine JSON-Zeile pro Ereignis */
async function streamEvents<E>(path: string, body: unknown, onEvent: (e: E) => void, signal?: AbortSignal): Promise<void> {
  let res: Response
  try {
    res = await fetch(API_URL + path, {
      method: 'POST', credentials: 'include', signal, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError('Server nicht erreichbar', 0)
  }
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => null)
    throw new ApiError(err?.error || `Fehler ${res.status}`, res.status, err ?? undefined)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    buf += decoder.decode(value, { stream: !done })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) onEvent(JSON.parse(line) as E)
    }
    if (done) break
  }
}

/** Text vorlesen lassen (Google Cloud oder Gemini); liefert eine MP3- bzw. WAV-Datei */
async function aiSpeak(text: string, lang: string, signal?: AbortSignal): Promise<Blob> {
  let res: Response
  try {
    res = await fetch(API_URL + '/ai/speak', {
      method: 'POST', credentials: 'include', signal, body: JSON.stringify({ text, lang }),
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError('Server nicht erreichbar', 0)
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new ApiError(err?.error || `Fehler ${res.status}`, res.status, err ?? undefined)
  }
  return res.blob()
}

/** Schickt eine Nachricht an den Assistenten; die Antwort kommt Zeile für Zeile als Ereignis */
function aiChat(body: { history: AiMessage[]; text: string; lang: string; today: string; mode?: 'assistant' | 'tutor'; card?: AiStudyCard }, onEvent: (e: AiEvent) => void, signal?: AbortSignal) {
  return streamEvents<AiEvent>('/ai/chat', body, onEvent, signal)
}

export type CourseEvent =
  | { t: 'progress'; chars: number }
  | { t: 'result'; course: Course; model: string }
  | { t: 'error'; error: string }

/** Kursmaterial analysieren lassen (dauert oft 30–120 Sekunden) */
function aiCourse(body: { text: string; title?: string; lang: string } | { video: string; start?: number; end?: number; title?: string; lang: string }, onEvent: (e: CourseEvent) => void, signal?: AbortSignal) {
  return streamEvents<CourseEvent>('/ai/course', body, onEvent, signal)
}
