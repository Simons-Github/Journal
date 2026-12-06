import { Router } from 'express'
import type { Prisma } from './generated/prisma/client.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { prisma } from './db.js'
import { requireAuth } from './auth.js'
import { HttpError, handler } from './http.js'
import { MAX_BYTES, snapshot } from './workspace.js'
import { OpError, type Change, type Data } from '../mcp/ops.js'
import { registerTools, type Backend } from '../mcp/tools.js'

/**
 * Remote-MCP-Endpunkt (Streamable HTTP, ohne Sitzung): Claude Code verbindet sich mit
 *   claude mcp add --transport http journal https://<host>/api/mcp --header "Authorization: Bearer wm_…"
 * Es gelten dieselben Regeln wie bei PUT /api/workspace: Versionsprüfung, Sicherung vor jeder Änderung, kein „force“.
 */
const MAX_ATTEMPTS = 4

const asData = (v: Prisma.JsonValue | undefined): Data =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Data

function backend(userId: string): Backend {
  const load = async () => {
    const w = await prisma.workspace.findUnique({ where: { userId } })
    if (!w) throw new OpError('Es gibt noch keinen Workspace. Melde dich einmal in der App an, damit er synchronisiert wird.')
    return w
  }
  return {
    read: async fn => fn(asData((await load()).data)),
    async mutate<R>(label: string, fn: (d: Data) => Change<R>): Promise<R> {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const current = await load()
        const { data, result } = fn(asData(current.data))
        if (JSON.stringify(data).length > MAX_BYTES) throw new OpError('Der Workspace wäre zu groß (max. 4 MB).')
        const saved = await prisma.$transaction(async tx => {
          // Nur schreiben, wenn der Stand noch derselbe ist (sonst hat zwischendurch ein Gerät gespeichert)
          const { count } = await tx.workspace.updateMany({
            where: { userId, version: current.version },
            data: { data: data as Prisma.InputJsonValue, version: current.version + 1 },
          })
          if (!count) return false
          await snapshot(tx, userId, current, `Claude Code: ${label}`.slice(0, 80))
          return true
        })
        if (saved) return result
      }
      throw new OpError('Der Workspace wird gerade laufend geändert – bitte gleich noch einmal versuchen.')
    },
  }
}

export const mcpRouter = Router()

// Nur mit Token: Der Endpunkt ist für Programme gedacht, nicht für die Browser-Sitzung
mcpRouter.use(requireAuth, (req, _res, next) => {
  next(req.viaToken ? undefined : new HttpError(401, 'Dieser Endpunkt braucht ein Zugriffs-Token (Authorization: Bearer …)'))
})

mcpRouter.post('/', handler(async (req, res) => {
  const server = new McpServer({ name: 'journal', version: '1.0.0' })
  registerTools(server, backend(req.userId!))
  // Zustandslos: pro Anfrage ein eigener Server, passend für Serverless-Funktionen
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}) })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}))

// Ohne Sitzungen gibt es keinen Server-Stream und nichts zu beenden
const notAllowed = (_req: unknown, res: { status(n: number): { set(h: string, v: string): { json(b: unknown): void } } }) =>
  res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null })
mcpRouter.get('/', notAllowed)
mcpRouter.delete('/', notAllowed)
