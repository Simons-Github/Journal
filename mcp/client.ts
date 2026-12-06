import { OpError, type Change, type Data } from './ops.js'

/** Zugang zur Journal-API: Adresse und persönliches Token kommen aus der Umgebung (.mcp.json) */
export interface Config { url: string; token: string }

export function configFromEnv(env = process.env): Config {
  const token = env.JOURNAL_TOKEN?.trim()
  if (!token) throw new Error('JOURNAL_TOKEN fehlt. Token in der App unter Einstellungen → Zugriffs-Tokens erstellen.')
  const url = (env.JOURNAL_URL?.trim() || 'http://localhost:3001').replace(/\/+$/, '')
  return { url, token }
}

interface Remote { data: Data; version: number }
const MAX_ATTEMPTS = 4

async function call(cfg: Config, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let res: Response
  try {
    res = await fetch(cfg.url + '/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new OpError(`Journal-Server unter ${cfg.url} nicht erreichbar (läuft „npm run dev“, stimmt JOURNAL_URL?)`)
  }
  const json = await res.json().catch(() => null)
  if (res.status === 401) throw new OpError('Das Token wurde abgelehnt. Ist es widerrufen? In der App ein neues erstellen.')
  return { status: res.status, body: json }
}

async function load(cfg: Config): Promise<Remote> {
  const r = await call(cfg, 'GET', '/workspace')
  if (r.status !== 200) throw new OpError(r.body?.error || `Fehler ${r.status} beim Laden`)
  if (!r.body) throw new OpError('Auf dem Server gibt es noch keinen Workspace. Melde dich einmal in der App an, damit er synchronisiert wird.')
  return r.body as Remote
}

export async function read<R>(cfg: Config, fn: (d: Data) => R): Promise<R> {
  return fn((await load(cfg)).data)
}

/**
 * Laden → ändern → mit Version zurückschreiben. Wurde der Workspace dazwischen geändert (409),
 * wird die Änderung auf dem neuen Stand wiederholt. Es wird nie mit `force` überschrieben, und vor jeder
 * Änderung legt der Server eine Sicherung an, die du in der App wiederherstellen kannst.
 */
export async function mutate<R>(cfg: Config, label: string, fn: (d: Data) => Change<R>): Promise<R> {
  let current = await load(cfg)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data, result } = fn(current.data)
    const r = await call(cfg, 'PUT', '/workspace', { data, baseVersion: current.version, snapshot: `Claude Code: ${label}`.slice(0, 80) })
    if (r.status === 200) return result
    if (r.status === 409 && r.body?.workspace) { current = r.body.workspace as Remote; continue }
    throw new OpError(r.body?.error || `Fehler ${r.status} beim Speichern`)
  }
  throw new OpError('Der Workspace wird gerade laufend geändert – bitte gleich noch einmal versuchen.')
}
