import { afterEach, describe, expect, it, vi } from 'vitest'
import { diffHubEvents, sendHubEvents } from './hub-events.js'
import { verifyRequest } from './hub-protocol.js'

const NOW = new Date('2026-12-10T18:00:00Z')
const habits = [
  { id: 'h1', name: 'Lesen', routine: 'abend', kind: 'good' },
  { id: 'h2', name: 'Kein Zucker', kind: 'bad' },
]

describe('diffHubEvents', () => {
  it('meldet neu abgehakte gute Habits mit stabiler ID', () => {
    const before = { habits, habitLog: { '2026-12-09': ['h1'] } }
    const after = { habits, habitLog: { '2026-12-09': ['h1'], '2026-12-10': ['h1', 'h2'] } }
    expect(diffHubEvents(before, after, NOW)).toEqual([{
      id: 'habit:h1:2026-12-10', type: 'habit_completed', occurredAt: NOW.toISOString(),
      data: { date: '2026-12-10', habit: 'h1', habit_name: 'Lesen', routine: 'abend' },
    }])
  })

  it('ignoriert alte Tage und unbekannte Habits', () => {
    const after = { habits, habitLog: { '2026-11-01': ['h1'], '2026-12-10': ['weg'] } }
    expect(diffHubEvents({}, after, NOW)).toEqual([])
  })

  it('meldet neu erledigte Tasks einmal', () => {
    const before = { tasks: [{ id: 't1', title: 'A', done: true }, { id: 't2', title: 'B', done: false }] }
    const after = { tasks: [{ id: 't1', title: 'A', done: true }, { id: 't2', title: 'B', done: true, doneAt: '2026-12-10T17:00:00Z', priority: 'Hoch' }, { id: 't3', title: 'C', done: false }] }
    const events = diffHubEvents(before, after, NOW)
    expect(events.map(e => e.id)).toEqual(['task:t2'])
    expect(events[0]!.data).toEqual({ date: '2026-12-10', title: 'B', due: '', priority: 'Hoch' })
  })

  it('begrenzt die Anzahl je Speichern', () => {
    const tasks = Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, done: true }))
    expect(diffHubEvents({}, { tasks }, NOW)).toHaveLength(20)
  })
})

describe('sendHubEvents', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
  const secret = 's'.repeat(40)
  const event = { id: 'task:t1', type: 'task_completed', occurredAt: NOW.toISOString(), data: { title: 'A' } }

  it('sendet signiert und hört bei „nicht verknüpft“ auf', async () => {
    vi.stubEnv('HUB_URL', 'http://hub.test/')
    vi.stubEnv('HUB_SECRET', secret)
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"linked":false}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await sendHubEvents('u1', [event, { ...event, id: 'task:t2' }])).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('http://hub.test/api/events')
    const headers = init.headers as Record<string, string>
    expect(headers['x-hub-app']).toBe('journal')
    expect(verifyRequest(secret, headers['x-hub-signature'], 'POST', '/api/events', init.body as string)).toBe(true)
  })

  it('tut ohne Konfiguration nichts und wirft nie', async () => {
    vi.stubEnv('HUB_URL', '')
    expect(await sendHubEvents('u1', [event])).toBe(0)
    vi.stubEnv('HUB_URL', 'http://hub.test')
    vi.stubEnv('HUB_SECRET', secret)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect(await sendHubEvents('u1', [event])).toBe(0)
  })
})
