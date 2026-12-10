import type Anthropic from '@anthropic-ai/sdk'
import { prisma } from '../db.js'
import { HttpError } from '../http.js'
import { apiBase } from './groq.js'
import { priceOf, recordUsage } from './usage.js'

/**
 * Chat des Assistenten über Groq (OpenAI-Format), für Nutzer ohne Anthropic-Key.
 * Der Verlauf bleibt im Claude-Format: Der Browser muss nicht wissen, wer antwortet.
 * Der Free-Plan erlaubt nur 8.000 Tokens pro Minute, deshalb wird jede Anfrage klein gehalten.
 */
export const groqModel = () => process.env.AI_GROQ_CHAT_MODEL || 'openai/gpt-oss-120b'
/** Zusammen mit der Antwort unter den 8.000 Tokens pro Minute */
const MAX_INPUT = 6_000
const MAX_OUTPUT = 1_500
const MAX_STEPS = 5
const MAX_TOOL_CHARS = 5_000
/** Eigene Grenze für den Server-Key (alle Nutzer, 24 h), unter dem Free-Plan: 1.000 Anfragen und 200.000 Tokens pro Tag */
export const CHAT_LIMIT = { requests: 900, tokens: 180_000 }
export const CHAT_SHARED_MODEL = 'groq-shared-chat'

const exhausted = (shared: boolean) => new HttpError(429, shared
  ? 'Das Gratis-Kontingent für den Assistenten ist gerade aufgebraucht – hinterlege in den Einstellungen deinen eigenen Groq- oder Anthropic-Key, dann geht es sofort weiter'
  : 'Dein Kontingent bei Groq ist gerade aufgebraucht – bitte später erneut versuchen')

export type Msg =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export function toGroq(history: Anthropic.MessageParam[]): Msg[] {
  const out: Msg[] = []
  for (const m of history) {
    if (typeof m.content === 'string') { out.push({ role: m.role as 'user', content: m.content }); continue }
    if (m.role === 'assistant') {
      const text = m.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
      const calls = m.content.flatMap(b => (b.type === 'tool_use' ? [{ id: b.id, type: 'function' as const, function: { name: b.name, arguments: JSON.stringify(b.input) } }] : []))
      if (text || calls.length) out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) })
      continue
    }
    for (const b of m.content) {
      if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '') })
    }
  }
  return out
}

/** Grob geschätzt, eher zu hoch */
const tokens = (v: unknown) => Math.ceil(JSON.stringify(v).length / 3.5)

const clip = (messages: Msg[], max: number): Msg[] =>
  messages.map(m => (m.role === 'tool' && m.content.length > max ? { ...m, content: m.content.slice(0, max) + '\n[… gekürzt]' } : m))

/** Passt den Verlauf ins Budget: erst lange Werkzeug-Ergebnisse kürzen, dann die ältesten Fragen weglassen */
export function fit(messages: Msg[], budget: number): Msg[] {
  let out = clip(messages, MAX_TOOL_CHARS)
  while (tokens(out) > budget) {
    const next = out.findIndex((m, i) => i > 0 && m.role === 'user')
    if (next < 0) break
    out = out.slice(next)
  }
  for (const max of [2_500, 1_000, 300]) {
    if (tokens(out) <= budget) break
    out = clip(out, max)
  }
  return out
}

interface Completion {
  choices?: { message: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }; finish_reason: string }[]
  usage?: { prompt_tokens: number; completion_tokens: number }
  error?: { code?: string }
}

export interface GroqAuth { key: string; shared: boolean; userId: string }

async function reserve(auth: GroqAuth, estimate: number): Promise<string> {
  const userId = auth.userId
  const row = await prisma.aiUsage.create({ data: { userId, model: CHAT_SHARED_MODEL, inputTokens: estimate, outputTokens: 0, costMicros: 0 } })
  const r = await prisma.aiUsage.aggregate({
    where: { model: CHAT_SHARED_MODEL, createdAt: { gt: new Date(Date.now() - 24 * 3600_000) } },
    _sum: { inputTokens: true, outputTokens: true }, _count: true,
  })
  if (r._count > CHAT_LIMIT.requests || (r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0) > CHAT_LIMIT.tokens) {
    await prisma.aiUsage.delete({ where: { id: row.id } })
    throw exhausted(auth.shared)
  }
  return row.id
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted()
  const stop = () => { clearTimeout(timer); reject(signal.reason) }
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
  signal.addEventListener('abort', stop, { once: true })
})

async function complete(auth: GroqAuth, system: string, messages: Msg[], tools: unknown[], signal: AbortSignal) {
  const model = groqModel()
  const fixed = tokens(system) + tokens(tools)
  const body = {
    model, messages: [{ role: 'system', content: system }, ...fit(messages, MAX_INPUT - fixed)],
    // Eine leere Werkzeug-Liste lehnt die API ab (Tutor-Modus braucht keine Werkzeuge)
    ...(tools.length ? { tools } : {}),
    max_completion_tokens: MAX_OUTPUT, reasoning_effort: 'low', include_reasoning: false,
  }
  for (let attempt = 0; ; attempt++) {
    const reservation = auth.shared ? await reserve(auth, tokens(body.messages) + tokens(tools) + MAX_OUTPUT) : null
    const settle = async (input: number, output: number) => {
      if (reservation) await prisma.aiUsage.update({ where: { id: reservation }, data: { inputTokens: input, outputTokens: output } })
    }
    const res = await fetch(`${apiBase()}/chat/completions`, {
      method: 'POST', headers: { Authorization: `Bearer ${auth.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    }).catch(e => { if (signal.aborted) throw e; throw new HttpError(502, 'Groq ist nicht erreichbar') })
    const data = await res.json().catch(() => null) as Completion | null
    if (res.ok && data?.choices?.[0]) {
      const u = data.usage ?? { prompt_tokens: tokens(body.messages) + tokens(tools), completion_tokens: MAX_OUTPUT }
      await settle(u.prompt_tokens, u.completion_tokens)
      if (!auth.shared) {
        const p = priceOf(model)
        await recordUsage(auth.userId, model, { inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens, costMicros: Math.ceil(u.prompt_tokens * p.input + u.completion_tokens * p.output) })
      }
      return data.choices[0]
    }
    // Abgelehnte Anfragen verbrauchen keine Tokens, zählen aber als Anfrage
    await settle(0, 0)
    console.error('[ai/groq-chat]', res.status, data?.error?.code ?? '')
    if (res.status === 429) {
      const pause = Number(res.headers.get('retry-after') ?? Infinity)
      // Nur die Grenze pro Minute: kurz warten und noch einmal
      if (pause <= 30 && attempt < 2) { await wait(pause * 1000, signal); continue }
      if (pause <= 60) throw new HttpError(429, 'Groq ist gerade ausgelastet – bitte gleich noch einmal versuchen')
      throw exhausted(auth.shared)
    }
    // Das Modell hat gelegentlich einen Werkzeug-Aufruf verhauen
    if (res.status === 400 && data?.error?.code === 'tool_use_failed' && attempt < 1) continue
    if (res.status === 413) throw new HttpError(413, 'Das ist zu viel auf einmal für Groq – bitte kürzer fragen oder einen neuen Chat beginnen')
    if (res.status === 401 || res.status === 403) {
      throw new HttpError(502, auth.shared ? 'Der Assistent über Groq ist gerade nicht eingerichtet' : 'Dein Groq-API-Key wurde abgelehnt – bitte in den Einstellungen prüfen')
    }
    throw new HttpError(502, 'Groq konnte nicht antworten')
  }
}

export async function groqChat(opts: {
  auth: GroqAuth
  system: string
  history: Anthropic.MessageParam[]
  text: string
  tools: Anthropic.Tool[]
  signal: AbortSignal
  onText: (text: string) => void
  runTools: (calls: Anthropic.ToolUseBlock[]) => Promise<Anthropic.ToolResultBlockParam[]>
}): Promise<{ added: Anthropic.MessageParam[]; stop: string | null }> {
  const tools = opts.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }))
  const added: Anthropic.MessageParam[] = [{ role: 'user', content: opts.text }]
  let stop: string | null = null
  for (let step = 0; step < MAX_STEPS; step++) {
    const choice = await complete(opts.auth, opts.system, toGroq([...opts.history, ...added]), tools, opts.signal)
    const { content, tool_calls = [] } = choice.message
    const calls = tool_calls.map(c => {
      // Kaputtes JSON landet als leere Eingabe bei der Prüfung des Werkzeugs, die den Fehler meldet
      let input: unknown = {}
      try { input = JSON.parse(c.function.arguments || '{}') } catch { /* siehe oben */ }
      return { type: 'tool_use', id: c.id, name: c.function.name, input } as Anthropic.ToolUseBlock
    })
    if (content) opts.onText(content)
    stop = choice.finish_reason === 'length' ? 'max_tokens' : calls.length ? 'tool_use' : 'end_turn'
    if (!content && !calls.length) break
    added.push({ role: 'assistant', content: [...(content ? [{ type: 'text' as const, text: content }] : []), ...calls] })
    if (!calls.length) break
    added.push({ role: 'user', content: await opts.runTools(calls) })
  }
  return { added, stop }
}
