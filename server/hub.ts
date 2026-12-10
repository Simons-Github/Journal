import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { prisma } from './db.js'
import { requireAuth, requireSession } from './auth.js'
import { HttpError, handler } from './http.js'
import { backend } from './mcp.js'
import { OpError, addTasks, type Change, type Data } from '../mcp/ops.js'
import { LINK_CODE_TTL_S, PROTOCOL_VERSION, SIGNATURE_HEADER, signLinkCode, verifyRequest, type Manifest } from './hub-protocol.js'

/**
 * Anbindung an den Berger Labs Hub (Protokoll in hub-protocol.ts).
 * Der Hub darf nur die Aktionen aus dem Manifest ausführen, keine beliebigen Änderungen am Workspace.
 * Konfiguration: HUB_URL (Adresse des Hubs) und HUB_SECRET (dasselbe Geheimnis wie APP_JOURNAL_SECRET im Hub).
 */
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { rawBody?: string } }
}

const APP_ID = 'journal'

export const MANIFEST: Manifest = {
  protocol: PROTOCOL_VERSION,
  app: APP_ID,
  name: 'Journal',
  description: '12 Week Mastery: Journal, Habits und Tasks',
  connectPath: '/hub-verbinden',
  triggers: [
    {
      id: 'habit_completed',
      label: 'Habit abgehakt',
      description: 'Ein guter Habit wurde für einen Tag abgehakt (in der App, per Claude Code oder auf einem anderen Gerät).',
      fields: [
        { key: 'date', label: 'Tag', type: 'date' },
        { key: 'habit_name', label: 'Habit', type: 'string' },
        { key: 'routine', label: 'Routine', type: 'string', options: [{ value: 'morgen', label: 'Morgen' }, { value: 'abend', label: 'Abend' }] },
      ],
    },
    {
      id: 'task_completed',
      label: 'Task erledigt',
      fields: [
        { key: 'date', label: 'Erledigt am', type: 'date' },
        { key: 'title', label: 'Titel', type: 'string' },
        { key: 'due', label: 'Fällig am', type: 'date' },
        { key: 'priority', label: 'Priorität', type: 'string', options: [{ value: 'Hoch', label: 'Hoch' }, { value: 'Mittel', label: 'Mittel' }, { value: 'Gering', label: 'Gering' }] },
      ],
    },
  ],
  actions: [
    {
      id: 'complete_habit',
      label: 'Habit abhaken',
      description: 'Hakt einen Habit an einem Tag ab (bleibt abgehakt, wenn er es schon war).',
      inputs: [
        { key: 'habit', label: 'Habit', type: 'string', required: true, optionsFrom: 'habits' },
        { key: 'date', label: 'Tag', type: 'date', required: true },
      ],
    },
    {
      id: 'create_task',
      label: 'Task anlegen',
      inputs: [
        { key: 'title', label: 'Titel', type: 'string', required: true },
        { key: 'due', label: 'Fällig am', type: 'date' },
      ],
    },
  ],
}

function hubConfig() {
  const url = process.env.HUB_URL?.replace(/\/+$/, '')
  const secret = process.env.HUB_SECRET ?? ''
  if (!url || secret.length < 32) throw new HttpError(503, 'Der Hub ist nicht eingerichtet (HUB_URL und HUB_SECRET fehlen)')
  return { url, secret }
}

/** Nur Anfragen, die der Hub mit dem gemeinsamen Geheimnis signiert hat */
function requireHub(req: Request, _res: Response, next: NextFunction) {
  try {
    const { secret } = hubConfig()
    const header = req.headers[SIGNATURE_HEADER]
    const ok = verifyRequest(secret, Array.isArray(header) ? header[0] : header, req.method, req.originalUrl, req.rawBody ?? '')
    next(ok ? undefined : new HttpError(401, 'Ungültige Signatur'))
  } catch (e) { next(e) }
}

// ---------- Aktionen (reine Funktionen, getestet in hub.test.ts) ----------
interface Habit { id: string; name: string; icon?: string; kind?: string; archived?: boolean }
const habitsOf = (d: Data) => (Array.isArray(d.habits) ? d.habits : []) as Habit[]

export function habitOptions(d: Data) {
  return habitsOf(d)
    .filter(h => !h.archived && h.kind !== 'bad')
    .map(h => ({ value: h.id, label: [h.icon, h.name].filter(Boolean).join(' ') }))
}

export function completeHabit(d: Data, habitId: string, date: string): Change<{ habit: string; date: string; already: boolean }> {
  const habit = habitsOf(d).find(h => h.id === habitId)
  if (!habit) throw new OpError('Diesen Habit gibt es im Journal nicht mehr')
  const log = (d.habitLog && typeof d.habitLog === 'object' && !Array.isArray(d.habitLog) ? d.habitLog : {}) as Record<string, string[]>
  const day = Array.isArray(log[date]) ? log[date] : []
  if (day.includes(habitId)) return { data: d, result: { habit: habit.name, date, already: true } }
  return {
    data: { ...d, habitLog: { ...log, [date]: [...day, habitId] } },
    result: { habit: habit.name, date, already: false },
  }
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT')
const actionRequest = z.object({ userId: z.string().uuid(), input: z.record(z.string(), z.unknown()), deliveryId: z.string().max(100) })
const inputs = {
  complete_habit: z.object({ habit: z.string().min(1).max(100), date }),
  create_task: z.object({ title: z.string().trim().min(1).max(300), due: date.optional() }),
}

async function existingUser(id: string) {
  if (!(await prisma.user.findUnique({ where: { id }, select: { id: true } }))) throw new HttpError(404, 'Unbekannter Journal-Nutzer')
}

export const hubRouter = Router()

hubRouter.get('/manifest', (_req, res) => res.json(MANIFEST))

/** Nutzer stimmt im Journal zu: signierter Code für den Hub, Weiterleitung nur an die eingestellte HUB_URL */
hubRouter.post('/link-code', requireAuth, requireSession, handler(async (req, res) => {
  const { state } = z.object({ state: z.string().min(16).max(200) }).parse(req.body)
  const { url, secret } = hubConfig()
  const code = signLinkCode(secret, { app: APP_ID, sub: req.userId!, state, exp: Math.floor(Date.now() / 1000) + LINK_CODE_TTL_S })
  res.json({ redirect: `${url}/api/links/callback?app=${APP_ID}&code=${encodeURIComponent(code)}` })
}))

hubRouter.get('/options/habits', requireHub, handler(async (req, res) => {
  const userId = z.string().uuid().parse(req.query.user)
  await existingUser(userId)
  res.json(await backend(userId, 'Hub').read(habitOptions).catch(e => {
    if (e instanceof OpError) return []
    throw e
  }))
}))

hubRouter.post('/actions/:action', requireHub, handler(async (req, res) => {
  const { userId, input } = actionRequest.parse(req.body)
  await existingUser(userId)
  const ws = backend(userId, 'Hub')
  try {
    switch (req.params.action) {
      case 'complete_habit': {
        const { habit, date } = inputs.complete_habit.parse(input)
        // Schon abgehakt: nichts speichern, damit kein offenes Gerät unnötig einen Konflikt bekommt
        const check = await ws.read(d => completeHabit(d, habit, date).result)
        return res.json(check.already ? check : await ws.mutate('Habit abgehakt', d => completeHabit(d, habit, date)))
      }
      case 'create_task': {
        const { title, due } = inputs.create_task.parse(input)
        return res.json(await ws.mutate('Task angelegt', d => addTasks(d, [{ title, due }])))
      }
      default:
        throw new HttpError(404, `Unbekannte Aktion „${req.params.action}“`)
    }
  } catch (e) {
    if (e instanceof OpError) throw new HttpError(422, e.message)
    throw e
  }
}))
