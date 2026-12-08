import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; userId: string; model: string; inputTokens: number; costMicros: number; createdAt: Date }
const db = vi.hoisted(() => ({ rows: [] as Row[], n: 0 }))

vi.mock('../db.js', () => ({
  prisma: {
    aiUsage: {
      aggregate: async ({ where }: { where: { model: string; createdAt: { gt: Date } } }) => {
        const hit = db.rows.filter(r => r.model === where.model && r.createdAt > where.createdAt.gt)
        return { _sum: { inputTokens: hit.reduce((a, r) => a + r.inputTokens, 0) }, _count: hit.length }
      },
      create: async ({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => { const row = { ...data, id: String(++db.n), createdAt: new Date() }; db.rows.push(row); return row },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(db.rows.find(r => r.id === where.id)!, data),
      delete: async ({ where }: { where: { id: string } }) => { db.rows = db.rows.filter(r => r.id !== where.id) },
    },
    userApiKey: { findMany: async () => ownKeys },
    user: { findUnique: async () => ({ email: 'someone@example.com' }) },
  },
}))

let ownKeys: { provider: string; secret: string }[] = []

const { SHARED_LIMITS, SHARED_MODEL, sharedAvailable, spokenText, transcribe } = await import('./groq.js')
const { encrypt, keysFor } = await import('./keys.js')

const rec = { audio: Buffer.from('x'), type: 'audio/webm', lang: 'de' as const, context: 'Was ist TDD?' }
const shared = { key: 'server-key', shared: true, userId: 'u1' }
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers }))
const past = (seconds: number, hoursAgo: number, n = 1) => {
  for (let i = 0; i < n; i++) db.rows.push({ id: `p${db.n++}`, userId: 'other', model: SHARED_MODEL, inputTokens: seconds, costMicros: 0, createdAt: new Date(Date.now() - hoursAgo * 3600_000) })
}

beforeEach(() => { db.rows = []; ownKeys = [] })
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('shared Groq quota', () => {
  it('counts at least 10 seconds per request and costs nothing against the AI budget', async () => {
    vi.stubGlobal('fetch', answer({ duration: 3.2, segments: [{ text: ' Hallo' }] }))
    expect(await transcribe(rec, shared)).toBe('Hallo')
    expect(db.rows).toMatchObject([{ inputTokens: 10, costMicros: 0, model: SHARED_MODEL }])
  })

  it('counts the real length of longer recordings', async () => {
    vi.stubGlobal('fetch', answer({ duration: 42.1, text: 'x' }))
    await transcribe(rec, shared)
    expect(db.rows[0].inputTokens).toBe(43)
  })

  it('never calls Groq once a limit would be exceeded', async () => {
    const [hour, day] = SHARED_LIMITS
    for (const fill of [() => past(hour.seconds, 0.5), () => past(day.seconds, 5), () => past(10, 5, day.requests)]) {
      db.rows = []
      fill()
      const before = db.rows.length
      const call = answer({ text: 'x' })
      vi.stubGlobal('fetch', call)
      await expect(transcribe(rec, shared)).rejects.toMatchObject({ status: 429, body: { code: 'quota' } })
      expect(call).not.toHaveBeenCalled()
      expect(db.rows).toHaveLength(before)
      expect(await sharedAvailable()).toBe(false)
    }
  })

  it('frees the quota again after a day', async () => {
    past(SHARED_LIMITS[1].seconds, 25)
    expect(await sharedAvailable()).toBe(true)
  })

  it('does not apply to a user’s own key', async () => {
    past(SHARED_LIMITS[1].seconds, 1)
    vi.stubGlobal('fetch', answer({ text: 'eigener' }))
    expect(await transcribe(rec, { key: 'own', shared: false, userId: 'u1' })).toBe('eigener')
    expect(db.rows).toHaveLength(1)
  })

  it('does not retry on 429 and tells a short pause from a used-up quota', async () => {
    const day = answer({}, 429, { 'retry-after': '3600' })
    vi.stubGlobal('fetch', day)
    await expect(transcribe(rec, shared)).rejects.toMatchObject({ status: 429, body: { code: 'quota' } })
    expect(day).toHaveBeenCalledTimes(1)
    vi.stubGlobal('fetch', answer({}, 429, { 'retry-after': '3' }))
    const err = await transcribe(rec, shared).catch(e => e)
    expect(err.status).toBe(429)
    expect(err.body?.code).toBeUndefined()
  })
})

describe('Groq key choice', () => {
  beforeEach(() => {
    vi.stubEnv('AI_KEYS_SECRET', 'a'.repeat(32))
    vi.stubEnv('AI_SERVER_KEY_EMAILS', 'owner@example.com')
    vi.stubEnv('ANTHROPIC_API_KEY', 'server-anthropic')
    vi.stubEnv('GEMINI_API_KEY', 'server-gemini')
    vi.stubEnv('YOUTUBE_API_KEY', 'server-youtube')
    vi.stubEnv('GROQ_API_KEY', 'server-groq')
  })

  it('shares only the Groq key with everyone', async () => {
    const { keys, source } = await keysFor('u1')
    expect(keys).toEqual({ groq: 'server-groq' })
    expect(source).toEqual({ groq: 'server' })
  })

  it('prefers the user’s own key', async () => {
    ownKeys = [{ provider: 'groq', secret: encrypt('own-groq') }]
    const { keys, source } = await keysFor('u1')
    expect(keys.groq).toBe('own-groq')
    expect(source.groq).toBe('own')
  })
})

describe('spokenText', () => {
  it('drops sentences invented from silence', () => {
    expect(spokenText({ segments: [
      { text: ' Die Fläche.', no_speech_prob: 0.02, avg_logprob: -0.2 },
      { text: ' Untertitel im Auftrag des ZDF', no_speech_prob: 0.9, avg_logprob: -0.9 },
    ] })).toBe('Die Fläche.')
  })
})
