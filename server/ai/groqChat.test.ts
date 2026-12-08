import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; model: string; inputTokens: number; outputTokens: number; costMicros: number; createdAt: Date }
const db = vi.hoisted(() => ({ rows: [] as Row[], n: 0 }))

vi.mock('../db.js', () => ({
  prisma: {
    aiUsage: {
      aggregate: async ({ where }: { where: { model: string } }) => {
        const hit = db.rows.filter(r => r.model === where.model)
        return { _sum: { inputTokens: hit.reduce((a, r) => a + r.inputTokens, 0), outputTokens: hit.reduce((a, r) => a + r.outputTokens, 0) }, _count: hit.length }
      },
      create: async ({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => { const row = { ...data, id: String(++db.n), createdAt: new Date() }; db.rows.push(row); return row },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(db.rows.find(r => r.id === where.id)!, data),
      delete: async ({ where }: { where: { id: string } }) => { db.rows = db.rows.filter(r => r.id !== where.id) },
    },
  },
}))

const { CHAT_LIMIT, CHAT_SHARED_MODEL, fit, groqChat, toGroq } = await import('./groqChat.js')
type Msg = import('./groqChat.js').Msg

const reply = (message: object, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), { status, headers })
const run = (shared = true) => {
  const texts: string[] = []
  const runTools = vi.fn(async (calls: { id: string }[]) => calls.map(c => ({ type: 'tool_result' as const, tool_use_id: c.id, content: '[]' })))
  const done = groqChat({
    auth: { key: 'k', shared, userId: 'u' }, system: 's', history: [], text: 'Was steht an?',
    tools: [{ name: 'list_tasks', description: 'd', input_schema: { type: 'object' } }],
    signal: new AbortController().signal, onText: t => texts.push(t), runTools,
  })
  return { done, texts, runTools }
}

beforeEach(() => { db.rows = []; vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Groq chat', () => {
  it('runs tools and returns the history in Claude format', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply({ content: null, tool_calls: [{ id: 'fc_1', function: { name: 'list_tasks', arguments: '{"status":"open"}' } }] }))
      .mockResolvedValueOnce(reply({ content: 'Nichts.' }))
    vi.stubGlobal('fetch', call)
    const r = run()
    const { added, stop } = await r.done
    expect(r.texts).toEqual(['Nichts.'])
    expect(r.runTools.mock.calls[0][0]).toMatchObject([{ name: 'list_tasks', input: { status: 'open' } }])
    expect(added.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(stop).toBe('end_turn')
    const second = JSON.parse(call.mock.calls[1][1].body)
    expect(second.messages.at(-1)).toEqual({ role: 'tool', tool_call_id: 'fc_1', content: '[]' })
    expect(db.rows).toMatchObject([{ model: CHAT_SHARED_MODEL, inputTokens: 100, outputTokens: 20, costMicros: 0 }, {}])
  })

  it('never calls Groq once the shared limit would be exceeded', async () => {
    db.rows.push({ id: 'x', model: CHAT_SHARED_MODEL, inputTokens: CHAT_LIMIT.tokens, outputTokens: 0, costMicros: 0, createdAt: new Date() })
    const call = vi.fn()
    vi.stubGlobal('fetch', call)
    await expect(run().done).rejects.toMatchObject({ status: 429 })
    expect(call).not.toHaveBeenCalled()
    expect(db.rows).toHaveLength(1)
  })

  it('waits out the per-minute limit, but not the daily one', async () => {
    const short = vi.fn().mockResolvedValueOnce(reply({}, 429, { 'retry-after': '0' })).mockResolvedValueOnce(reply({ content: 'ok' }))
    vi.stubGlobal('fetch', short)
    await run().done
    expect(short).toHaveBeenCalledTimes(2)
    const long = vi.fn().mockResolvedValue(reply({}, 429, { 'retry-after': '4000' }))
    vi.stubGlobal('fetch', long)
    await expect(run().done).rejects.toMatchObject({ status: 429 })
    expect(long).toHaveBeenCalledTimes(1)
  })

  it('charges a user’s own key to their budget instead of the shared limit', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({ content: 'ok' })))
    await run(false).done
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0].model).toBe('openai/gpt-oss-120b')
    expect(db.rows[0].costMicros).toBeGreaterThan(0)
  })
})

describe('keeping requests small', () => {
  it('shortens long tool results and drops the oldest turns first', () => {
    const turn = (i: number): Msg[] => [{ role: 'user', content: `Frage ${i}` }, { role: 'assistant', content: 'a'.repeat(4000) }]
    const out = fit([...turn(1), ...turn(2), { role: 'user', content: 'neu' }, { role: 'tool', tool_call_id: 't', content: 'b'.repeat(40_000) }], 2000)
    expect(out[0]).toEqual({ role: 'user', content: 'neu' })
    expect(out[1].content!.length).toBeLessThan(5100)
  })

  it('ignores blocks only Claude understands', () => {
    expect(toGroq([{ role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 'y' }, { type: 'text', text: 'Hallo' }] }])).toEqual([{ role: 'assistant', content: 'Hallo' }])
  })
})
