import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import jwt from 'jsonwebtoken'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** Tokens für den MCP-Server: Bearer-Anmeldung, einmalige Anzeige, Widerruf und Einschränkungen */
const fake = vi.hoisted(() => {
  type Tok = { id: string; userId: string; name: string; tokenHash: string; last4: string; createdAt: Date; lastUsedAt: Date | null }
  const state = { tokens: [] as Tok[], workspace: null as null | { userId: string; data: unknown; version: number; updatedAt: Date }, n: 0 }
  const prisma = {
    apiToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => state.tokens.find(t => t.tokenHash === where.tokenHash) ?? null,
      findMany: async ({ where }: { where: { userId: string } }) => state.tokens.filter(t => t.userId === where.userId),
      count: async ({ where }: { where: { userId: string } }) => state.tokens.filter(t => t.userId === where.userId).length,
      create: async ({ data }: { data: Omit<Tok, 'id' | 'createdAt' | 'lastUsedAt'> }) => {
        const t = { ...data, id: `tok${++state.n}`, createdAt: new Date(), lastUsedAt: null }
        state.tokens.push(t); return t
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Tok> }) => Object.assign(state.tokens.find(t => t.id === where.id)!, data),
      deleteMany: async ({ where }: { where: { id: string; userId: string } }) => {
        const before = state.tokens.length
        state.tokens = state.tokens.filter(t => !(t.id === where.id && t.userId === where.userId))
        return { count: before - state.tokens.length }
      },
    },
    workspace: {
      findUnique: async () => state.workspace,
      create: async ({ data }: { data: { userId: string; data: unknown } }) => (state.workspace = { ...data, version: 1, updatedAt: new Date() }),
      update: async ({ data }: { data: { data: unknown; version: number } }) => (state.workspace = { ...state.workspace!, ...data }),
    },
    workspaceVersion: { findFirst: async () => null, findMany: async () => [], create: async () => ({}), deleteMany: async () => ({}) },
    $transaction: <T>(fn: (t: unknown) => Promise<T>) => fn(prisma),
  }
  return { state, prisma }
})
vi.mock('./db.js', () => ({ prisma: fake.prisma }))

const SECRET = 'test-secret-that-is-at-least-32-chars'
let server: Server
let base: string
let cookie: string

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', SECRET)
  const { default: app } = await import('./app.js')
  server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  cookie = `wm_session=${jwt.sign({ sub: 'user-1' }, SECRET)}`
})
afterAll(async () => { await new Promise(resolve => server.close(resolve)); vi.unstubAllEnvs() })
beforeEach(() => { fake.state.tokens = []; fake.state.workspace = null })

const req = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })

async function createToken(name = 'Claude Code') {
  const res = await req('POST', '/auth/tokens', { Cookie: cookie }, { name })
  return { status: res.status, body: await res.json() as { id: string; token: string; last4: string } }
}

describe('personal access tokens', () => {
  it('shows the token once and stores only a hash', async () => {
    const { status, body } = await createToken()
    expect(status).toBe(201)
    expect(body.token).toMatch(/^wm_/)
    expect(fake.state.tokens[0].tokenHash).not.toContain(body.token)
    const list = await (await req('GET', '/auth/tokens', { Cookie: cookie })).json() as Record<string, unknown>[]
    expect(list[0]).not.toHaveProperty('token')
    expect(list[0].last4).toBe(body.token.slice(-4))
  })

  it('lets a token read and save the workspace', async () => {
    const { body } = await createToken()
    const auth = { Authorization: `Bearer ${body.token}` }
    const put = await req('PUT', '/workspace', auth, { data: { tasks: [] }, baseVersion: 0 })
    expect(put.status).toBe(200)
    const get = await (await req('GET', '/workspace', auth)).json() as { version: number }
    expect(get.version).toBe(1)
    expect(fake.state.tokens[0].lastUsedAt).toBeInstanceOf(Date)
  })

  it('rejects unknown, malformed and revoked tokens', async () => {
    expect((await req('GET', '/workspace', { Authorization: 'Bearer wm_nope' })).status).toBe(401)
    expect((await req('GET', '/workspace', { Authorization: 'Bearer abc' })).status).toBe(401)
    const { body } = await createToken()
    expect((await req('DELETE', `/auth/tokens/${body.id}`, { Cookie: cookie }, {})).status).toBe(200)
    expect((await req('GET', '/workspace', { Authorization: `Bearer ${body.token}` })).status).toBe(401)
  })

  it('does not let a token manage tokens, the account or the AI keys', async () => {
    const { body } = await createToken()
    const auth = { Authorization: `Bearer ${body.token}` }
    expect((await req('POST', '/auth/tokens', auth, { name: 'x' })).status).toBe(403)
    expect((await req('GET', '/auth/tokens', auth)).status).toBe(403)
    expect((await req('DELETE', '/auth/account', auth, { password: 'x' })).status).toBe(403)
    expect((await req('GET', '/ai/keys', auth)).status).toBe(403)
  })

  it('limits the number of tokens', async () => {
    for (let i = 0; i < 10; i++) expect((await createToken(`t${i}`)).status).toBe(201)
    expect((await createToken('one too many')).status).toBe(409)
  })
})
