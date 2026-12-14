/**
 * Reine Funktionen auf dem Workspace-JSON (Format: src/store.tsx). Sie verändern nie das Eingabeobjekt,
 * sondern liefern den neuen Workspace und ein Ergebnis für Claude zurück. Fehler sind OpError mit
 * verständlichem Text, den Claude dem Nutzer weitergeben kann.
 */

export type Data = Record<string, unknown>
export type Priority = 'Hoch' | 'Mittel' | 'Gering' | ''
export type ProjectStatus = 'To Do' | 'Doing' | 'Done' | 'On Hold'

export const PRIORITIES = ['Hoch', 'Mittel', 'Gering', ''] as const
export const PROJECT_STATUSES = ['To Do', 'Doing', 'Done', 'On Hold'] as const

interface Task { id: string; title: string; done: boolean; due?: string; priority: Priority; projectId?: string; createdAt: string; doneAt?: string }
interface Project { id: string; name: string; status: ProjectStatus; areaId?: string; goalId?: string; archived?: boolean }
interface Goal { id: string; title: string; areaId?: string; done: boolean; deadline?: string; why: string }
interface Area { id: string; name: string; icon?: string; archived?: boolean }

interface Deck { id: string; name: string; icon: string; resourceId?: string; createdAt: string; archived?: boolean }
/** In der App heißt eine Resource im Studium und Quiz „Fach“; höchstens eines von goalId und projectId */
interface Subject { id: string; name: string; icon: string; areaId?: string; goalId?: string; projectId?: string; archived?: boolean }
export interface Choice { text: string; correct: boolean }
interface Card {
  id: string; deckId: string; front: string; back: string; createdAt: string
  due: string; interval: number; reps: number; lapses: number
  /** Genauer Zeitpunkt bei Lernschritten unter einem Tag (src/srs.ts) */
  dueAt?: string | null
  /** Multiple Choice: keine, eine oder mehrere richtig; `back` ist dann eine optionale Erklärung */
  choices?: Choice[]
  archived?: boolean
}

export class OpError extends Error {}

export interface Change<R> { data: Data; result: R }

/** Gleiche Form wie `uid()` in der App (src/utils.ts) */
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

const list = <T>(d: Data, key: string): T[] => (Array.isArray(d[key]) ? (d[key] as T[]) : [])
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function date(s: string, what: string): string {
  if (!isDate(s)) throw new OpError(`${what} muss ein gültiges Datum im Format JJJJ-MM-TT sein (erhalten: „${s}“)`)
  return s
}

function find<T extends { id: string }>(items: T[], id: string, what: string): T {
  const hit = items.find(x => x.id === id)
  if (!hit) throw new OpError(`${what} mit der ID „${id}“ gibt es nicht`)
  return hit
}

function requireProject(d: Data, id: string) { return find(list<Project>(d, 'projects'), id, 'Projekt') }
function requireGoal(d: Data, id: string) { return find(list<Goal>(d, 'goals'), id, 'Ziel') }
function requireArea(d: Data, id: string) { return find(list<Area>(d, 'areas'), id, 'Bereich') }
function requireSubject(d: Data, id: string) { return find(list<Subject>(d, 'resources'), id, 'Fach') }

const withKey = (d: Data, key: string, items: unknown[]): Data => ({ ...d, [key]: items })

/** Nur gesetzte Felder übernehmen; `null` entfernt ein optionales Feld */
function patch<T extends object>(target: T, changes: Record<string, unknown>): T {
  const out = { ...target } as Record<string, unknown>
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) continue
    if (v === null) delete out[k]
    else out[k] = v
  }
  return out as T
}

// ---------- Lesen ----------
export interface TaskFilter { status?: 'open' | 'done' | 'all'; due?: 'overdue' | 'today' | 'week' | 'none'; projectId?: string; query?: string; limit?: number }

export function listTasks(d: Data, f: TaskFilter) {
  const projects = list<Project>(d, 'projects')
  const t0 = today()
  const week = new Date(); week.setDate(week.getDate() + 7)
  const weekEnd = `${week.getFullYear()}-${String(week.getMonth() + 1).padStart(2, '0')}-${String(week.getDate()).padStart(2, '0')}`
  const q = f.query?.toLowerCase().trim()
  const rows = list<Task>(d, 'tasks').filter(t => {
    const status = f.status ?? 'open'
    if (status === 'open' && t.done) return false
    if (status === 'done' && !t.done) return false
    if (f.projectId && t.projectId !== f.projectId) return false
    if (q && !t.title.toLowerCase().includes(q)) return false
    switch (f.due) {
      case 'overdue': return !!t.due && t.due < t0 && !t.done
      case 'today': return t.due === t0
      case 'week': return !!t.due && t.due >= t0 && t.due <= weekEnd
      case 'none': return !t.due
      default: return true
    }
  })
  // Fällige zuerst (aufsteigend), Aufgaben ohne Datum zuletzt
  rows.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title))
  const limit = f.limit ?? 100
  return {
    today: t0,
    total: rows.length,
    tasks: rows.slice(0, limit).map(t => ({
      id: t.id, title: t.title, done: t.done, due: t.due ?? null, priority: t.priority,
      project: t.projectId ? { id: t.projectId, name: projects.find(p => p.id === t.projectId)?.name ?? null } : null,
    })),
  }
}

export function listProjects(d: Data, includeArchived = false) {
  const tasks = list<Task>(d, 'tasks')
  return list<Project>(d, 'projects')
    .filter(p => includeArchived || !p.archived)
    .map(p => {
      const own = tasks.filter(t => t.projectId === p.id)
      return { id: p.id, name: p.name, status: p.status, areaId: p.areaId ?? null, goalId: p.goalId ?? null, archived: !!p.archived, tasksOpen: own.filter(t => !t.done).length, tasksDone: own.filter(t => t.done).length }
    })
}

export function listGoals(d: Data, includeDone = false) {
  const projects = list<Project>(d, 'projects')
  return list<Goal>(d, 'goals')
    .filter(g => includeDone || !g.done)
    .map(g => ({ id: g.id, title: g.title, done: g.done, deadline: g.deadline ?? null, areaId: g.areaId ?? null, why: g.why ?? '', projects: projects.filter(p => p.goalId === g.id && !p.archived).length }))
}

export function listAreas(d: Data) {
  return list<Area>(d, 'areas').filter(a => !a.archived).map(a => ({ id: a.id, name: a.name }))
}

// ---------- Tasks ändern ----------
export interface NewTask { title: string; due?: string; priority?: Priority; projectId?: string }

export function addTasks(d: Data, inputs: NewTask[]): Change<{ added: { id: string; title: string }[] }> {
  if (!inputs.length) throw new OpError('Keine Tasks angegeben')
  const now = new Date().toISOString()
  const added: Task[] = inputs.map(i => {
    const title = i.title.trim()
    if (!title) throw new OpError('Ein Task braucht einen Titel')
    if (i.projectId) requireProject(d, i.projectId)
    const t: Task = { id: uid(), title, done: false, priority: i.priority ?? '', createdAt: now }
    if (i.due) t.due = date(i.due, 'Fälligkeit')
    if (i.projectId) t.projectId = i.projectId
    return t
  })
  return { data: withKey(d, 'tasks', [...list<Task>(d, 'tasks'), ...added]), result: { added: added.map(t => ({ id: t.id, title: t.title })) } }
}

export interface TaskPatch { id: string; title?: string; due?: string | null; priority?: Priority; projectId?: string | null; done?: boolean }

export function updateTask(d: Data, p: TaskPatch): Change<{ task: Task }> {
  const tasks = list<Task>(d, 'tasks')
  const old = find(tasks, p.id, 'Task')
  if (p.title !== undefined && !p.title.trim()) throw new OpError('Der Titel darf nicht leer sein')
  if (p.due) date(p.due, 'Fälligkeit')
  if (p.projectId) requireProject(d, p.projectId)
  const changes: Record<string, unknown> = { title: p.title?.trim(), due: p.due, priority: p.priority, projectId: p.projectId }
  if (p.done !== undefined && p.done !== old.done) {
    changes.done = p.done
    // Wie in der App: doneAt wird beim Abhaken gesetzt und beim Zurücknehmen entfernt
    changes.doneAt = p.done ? new Date().toISOString() : null
  }
  const next = patch(old, changes)
  return { data: withKey(d, 'tasks', tasks.map(t => (t.id === p.id ? next : t))), result: { task: next } }
}

export function deleteTask(d: Data, id: string): Change<{ deleted: { id: string; title: string } }> {
  const tasks = list<Task>(d, 'tasks')
  const old = find(tasks, id, 'Task')
  return { data: withKey(d, 'tasks', tasks.filter(t => t.id !== id)), result: { deleted: { id, title: old.title } } }
}

// ---------- Projekte ----------
export interface NewProject { name: string; status?: ProjectStatus; areaId?: string; goalId?: string }

export function addProject(d: Data, i: NewProject): Change<{ project: Project }> {
  const name = i.name.trim()
  if (!name) throw new OpError('Ein Projekt braucht einen Namen')
  if (i.areaId) requireArea(d, i.areaId)
  if (i.goalId) requireGoal(d, i.goalId)
  const project: Project = { id: uid(), name, status: i.status ?? 'To Do' }
  if (i.areaId) project.areaId = i.areaId
  if (i.goalId) project.goalId = i.goalId
  return { data: withKey(d, 'projects', [...list<Project>(d, 'projects'), project]), result: { project } }
}

export interface ProjectPatch { id: string; name?: string; status?: ProjectStatus; areaId?: string | null; goalId?: string | null; archived?: boolean }

export function updateProject(d: Data, p: ProjectPatch): Change<{ project: Project }> {
  const projects = list<Project>(d, 'projects')
  const old = find(projects, p.id, 'Projekt')
  if (p.name !== undefined && !p.name.trim()) throw new OpError('Der Name darf nicht leer sein')
  if (p.areaId) requireArea(d, p.areaId)
  if (p.goalId) requireGoal(d, p.goalId)
  const next = patch(old, { name: p.name?.trim(), status: p.status, areaId: p.areaId, goalId: p.goalId, archived: p.archived })
  return { data: withKey(d, 'projects', projects.map(x => (x.id === p.id ? next : x))), result: { project: next } }
}

// ---------- Ziele ----------
export interface NewGoal { title: string; areaId?: string; deadline?: string; why?: string }

export function addGoal(d: Data, i: NewGoal): Change<{ goal: Goal }> {
  const title = i.title.trim()
  if (!title) throw new OpError('Ein Ziel braucht einen Titel')
  if (i.areaId) requireArea(d, i.areaId)
  const goal: Goal = { id: uid(), title, done: false, why: i.why?.trim() ?? '' }
  if (i.areaId) goal.areaId = i.areaId
  if (i.deadline) goal.deadline = date(i.deadline, 'Deadline')
  return { data: withKey(d, 'goals', [...list<Goal>(d, 'goals'), goal]), result: { goal } }
}

export interface GoalPatch { id: string; title?: string; areaId?: string | null; deadline?: string | null; why?: string; done?: boolean }

export function updateGoal(d: Data, p: GoalPatch): Change<{ goal: Goal }> {
  const goals = list<Goal>(d, 'goals')
  const old = find(goals, p.id, 'Ziel')
  if (p.title !== undefined && !p.title.trim()) throw new OpError('Der Titel darf nicht leer sein')
  if (p.areaId) requireArea(d, p.areaId)
  if (p.deadline) date(p.deadline, 'Deadline')
  const next = patch(old, { title: p.title?.trim(), areaId: p.areaId, deadline: p.deadline, why: p.why, done: p.done })
  return { data: withKey(d, 'goals', goals.map(g => (g.id === p.id ? next : g))), result: { goal: next } }
}

// ---------- Fächer ----------
export function listSubjects(d: Data) {
  const decks = list<Deck>(d, 'decks')
  return list<Subject>(d, 'resources').map(r => ({ id: r.id, name: r.name, icon: r.icon, areaId: r.areaId ?? null, goalId: r.goalId ?? null, projectId: r.projectId ?? null, archived: !!r.archived, decks: decks.filter(k => k.resourceId === r.id).length }))
}

export interface SubjectLinkInput { goalId?: string | null; projectId?: string | null }

/** Ein Fach gehört zu höchstens einem Ziel oder Projekt: Wer das eine setzt, entfernt das andere */
function subjectLinks(d: Data, i: SubjectLinkInput): SubjectLinkInput {
  if (i.goalId && i.projectId) throw new OpError('Ein Fach kann nur mit einem Ziel oder einem Projekt verknüpft werden, nicht mit beidem')
  if (i.goalId) { requireGoal(d, i.goalId); return { goalId: i.goalId, projectId: null } }
  if (i.projectId) { requireProject(d, i.projectId); return { projectId: i.projectId, goalId: null } }
  return { goalId: i.goalId, projectId: i.projectId }
}

export interface NewSubject { name: string; icon?: string; areaId?: string; goalId?: string; projectId?: string }

export function addSubject(d: Data, i: NewSubject): Change<{ subject: Subject }> {
  const name = i.name.trim()
  if (!name) throw new OpError('Ein Fach braucht einen Namen')
  if (i.areaId) requireArea(d, i.areaId)
  // Ohne Angabe in den Studienbereich, wie beim Anlegen in der App (studyArea in src/store.tsx)
  const areas = list<Area>(d, 'areas')
  const areaId = i.areaId ?? (areas.find(a => a.id === 'a-school') ?? areas.find(a => /schule|school|studium|study|\buni/i.test(a.name)) ?? areas[0])?.id
  const subject = patch<Subject>({ id: uid(), name, icon: i.icon?.trim() || '📘' }, { areaId, ...subjectLinks(d, i) })
  return { data: withKey(d, 'resources', [...list<Subject>(d, 'resources'), subject]), result: { subject } }
}

export interface SubjectPatch extends SubjectLinkInput { id: string; name?: string; icon?: string; archived?: boolean }

export function updateSubject(d: Data, p: SubjectPatch): Change<{ subject: Subject }> {
  const old = requireSubject(d, p.id)
  if (p.name !== undefined && !p.name.trim()) throw new OpError('Der Name darf nicht leer sein')
  const next = patch(old, { name: p.name?.trim(), icon: p.icon?.trim() || undefined, archived: p.archived, ...subjectLinks(d, p) })
  return { data: withKey(d, 'resources', list<Subject>(d, 'resources').map(r => (r.id === p.id ? next : r))), result: { subject: next } }
}

// ---------- Quiz ----------
/** Wie isDue in src/srs.ts: Lernschritte unter einem Tag erst ab ihrem genauen Zeitpunkt */
const isCardDue = (c: Card, t0: string) => c.due < t0 || (c.due === t0 && (!c.dueAt || Date.parse(c.dueAt) <= Date.now()))
export function listDecks(d: Data) {
  const cards = list<Card>(d, 'cards')
  const t0 = today()
  const subjects = list<Subject>(d, 'resources')
  return list<Deck>(d, 'decks').map(k => {
    const own = cards.filter(c => c.deckId === k.id)
    const s = subjects.find(r => r.id === k.resourceId)
    // Wie activeCards in src/store.tsx: Archiviertes wird nicht abgefragt
    const archived = !!k.archived || !!s?.archived
    const active = own.filter(c => !c.archived)
    return { id: k.id, name: k.name, icon: k.icon, subject: s ? { id: s.id, name: s.name } : null, archived, cards: active.length, due: archived ? 0 : active.filter(c => isCardDue(c, t0)).length }
  })
}

export function listCards(d: Data, deckId: string, limit = 200) {
  const deck = find(list<Deck>(d, 'decks'), deckId, 'Stapel')
  const own = list<Card>(d, 'cards').filter(c => c.deckId === deckId)
  return { deck: { id: deck.id, name: deck.name }, total: own.length, cards: own.slice(0, limit).map(c => ({ id: c.id, front: c.front, back: c.back, ...(c.choices && { choices: c.choices }), due: c.due, ...(c.archived && { archived: true }) })) }
}

export function addDeck(d: Data, i: { name: string; icon?: string; subjectId?: string }): Change<{ deck: Deck }> {
  const name = i.name.trim()
  if (!name) throw new OpError('Ein Stapel braucht einen Namen')
  if (i.subjectId) requireSubject(d, i.subjectId)
  const deck: Deck = { id: uid(), name, icon: i.icon?.trim() || '🗂️', createdAt: new Date().toISOString() }
  if (i.subjectId) deck.resourceId = i.subjectId
  return { data: withKey(d, 'decks', [...list<Deck>(d, 'decks'), deck]), result: { deck } }
}

export function updateDeck(d: Data, p: { id: string; name?: string; icon?: string; subjectId?: string | null; archived?: boolean }): Change<{ deck: Deck }> {
  const decks = list<Deck>(d, 'decks')
  const old = find(decks, p.id, 'Stapel')
  if (p.name !== undefined && !p.name.trim()) throw new OpError('Der Name darf nicht leer sein')
  if (p.subjectId) requireSubject(d, p.subjectId)
  const next = patch(old, { name: p.name?.trim(), icon: p.icon?.trim() || undefined, resourceId: p.subjectId, archived: p.archived })
  return { data: withKey(d, 'decks', decks.map(k => (k.id === p.id ? next : k))), result: { deck: next } }
}

/** Format-Regeln für Karten, die ein Agent anlegt. Die App zeigt dieselbe Teilmenge an (src/cardText.ts). */
export const CARD_LIMITS = { front: 200, back: 600, core: 200, listItems: 7, diagram: 800, choice: 200, minChoices: 2, maxChoices: 8 }
const BULLET_LINE = /^\s*[-•*]\s+/
const NUMBER_LINE = /^\s*\d{1,3}[.)]\s+/

/** Welche Zeilen sind Listenpunkte? Eine einzelne nummerierte Zeile („3. Oktober 1990“) zählt nicht, wie in der App. */
function listLines(rows: string[]): boolean[] {
  const filled = rows.map((l, i) => ({ l, i })).filter(r => r.l.trim())
  const out = rows.map(() => false)
  filled.forEach(({ l, i }, n) => {
    out[i] = BULLET_LINE.test(l) || (NUMBER_LINE.test(l) && [filled[n - 1], filled[n + 1]].some(x => x && NUMBER_LINE.test(x.l)))
  })
  return out
}

const DIAGRAM_TYPES = /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|mindmap|timeline|gantt|pie)\b/

/** Trennt ```mermaid-Blöcke vom Text und prüft sie. Ob die Syntax stimmt, zeigt erst die App. */
function splitDiagrams(text: string, side: string, out: string[]): string {
  const codes: string[] = []
  const rest = text.replace(/^[ \t]*```mermaid[ \t]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gim, (_, code: string) => { codes.push(code.trim()); return '' })
  if (/```/.test(rest)) out.push(`${side}: Codeblöcke nur als \`\`\`mermaid … \`\`\` mit schließender Zeile`)
  if (codes.length > 1) out.push(`${side}: höchstens ein Diagramm`)
  for (const code of codes) {
    if (!DIAGRAM_TYPES.test(code)) out.push(`${side}: das Diagramm muss mit seinem Typ beginnen, z. B. „flowchart LR“`)
    if (code.length > CARD_LIMITS.diagram) out.push(`${side}: Diagramm länger als ${CARD_LIMITS.diagram} Zeichen`)
    if (/%%\{|<img|\bimg\s*:|^\s*click\s/im.test(code)) out.push(`${side}: im Diagramm sind keine Bilder, Klick-Aktionen oder %%{init}%% erlaubt`)
  }
  return rest.trim()
}

const HTML_TAG = /<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>/i
const withoutCode = (s: string) => s.replace(/`[^`\n]*`/g, '')

function choiceProblems(choices: Choice[]): string[] {
  const out: string[] = []
  if (choices.length < CARD_LIMITS.minChoices || choices.length > CARD_LIMITS.maxChoices) out.push(`Multiple Choice braucht ${CARD_LIMITS.minChoices} bis ${CARD_LIMITS.maxChoices} Antwortmöglichkeiten`)
  if (choices.some(c => !c.text)) out.push('leere Antwortmöglichkeit')
  if (choices.some(c => c.text.includes('\n'))) out.push('jede Antwortmöglichkeit ist eine einzelne Zeile')
  if (choices.some(c => c.text.length > CARD_LIMITS.choice)) out.push(`Antwortmöglichkeit länger als ${CARD_LIMITS.choice} Zeichen`)
  if (new Set(choices.map(c => c.text.toLowerCase())).size < choices.length) out.push('Antwortmöglichkeiten kommen doppelt vor')
  if (choices.some(c => HTML_TAG.test(withoutCode(c.text)))) out.push('kein HTML in den Antwortmöglichkeiten')
  return out
}

/** Bei Multiple Choice ist die Antwort eine optionale Erklärung; ist sie da, gelten für sie dieselben Regeln */
function cardProblems(fullFront: string, fullBack: string, choices?: Choice[]): string[] {
  if (!fullFront || (!fullBack && !choices)) return ['braucht Frage und Antwort']
  const out: string[] = choices ? choiceProblems(choices) : []
  const explained = !choices || !!fullBack
  const front = splitDiagrams(fullFront, 'Frage', out)
  const back = splitDiagrams(fullBack, 'Antwort', out)
  if (!front) out.push('die Frage braucht neben dem Diagramm einen Fragetext')
  if (explained && (/^\s*```/.test(fullBack) || !back)) out.push('die Antwort muss mit der Kernaussage beginnen, nicht mit einem Diagramm')
  if (front.length > CARD_LIMITS.front) out.push(`Frage länger als ${CARD_LIMITS.front} Zeichen`)
  if (back.length > CARD_LIMITS.back) out.push(`Antwort länger als ${CARD_LIMITS.back} Zeichen, bitte auf mehrere Karten aufteilen`)
  const rows = back.split('\n')
  const isItem = listLines(rows)
  if (listLines(front.split('\n')).some(Boolean)) out.push('die Frage darf keine Liste sein')
  if (isItem[0]) out.push('die Antwort muss mit der Kernaussage beginnen, nicht mit einer Liste')
  const end = rows.findIndex((l, i) => !l.trim() || isItem[i])
  if (rows.slice(0, end < 0 ? rows.length : end).join(' ').length > CARD_LIMITS.core) out.push(`die Kernaussage (erster Absatz) ist länger als ${CARD_LIMITS.core} Zeichen; kürzen und Details nach einer Leerzeile aufführen`)
  if (isItem.filter(Boolean).length > CARD_LIMITS.listItems) out.push(`mehr als ${CARD_LIMITS.listItems} Listenpunkte, bitte auf mehrere Karten aufteilen`)
  if (rows.some(l => /^(\s{2,}|\t)(?:[-•*]|\d{1,3}[.)])\s+/.test(l))) out.push('keine verschachtelten Listen')
  if (rows.some(l => /^\s*\* /.test(l))) out.push('Aufzählungen mit „- “ schreiben, nicht mit „* “')
  // Code-Spans ausnehmen, damit Karten über HTML oder Generics möglich bleiben
  const prose = withoutCode(`${front}\n${back}`)
  if (HTML_TAG.test(prose)) out.push('kein HTML (Tags, die zum Inhalt gehören, in `Backticks` setzen)')
  if (/^\s*#{1,6}\s/m.test(prose) || /^\s*\|.*\|\s*$/m.test(prose)) out.push('keine Überschriften oder Tabellen')
  return out
}

const cleanText = (s: string) => s.replace(/\r\n?/g, '\n').trim()
const cleanChoiceList = (c: Choice[]) => c.map(x => ({ text: cleanText(x.text), correct: x.correct === true }))

/** Neue Karten sind sofort fällig. Die Startwerte entsprechen newSchedule() in src/srs.ts. */
export function addCards(d: Data, deckId: string, inputs: { front: string; back?: string; choices?: Choice[] }[]): Change<{ added: number; deck: string }> {
  const deck = find(list<Deck>(d, 'decks'), deckId, 'Stapel')
  if (!inputs.length) throw new OpError('Keine Karten angegeben')
  const now = new Date().toISOString()
  const due = today()
  const cleaned = inputs.map(i => ({ front: cleanText(i.front), back: cleanText(i.back ?? ''), choices: i.choices && cleanChoiceList(i.choices) }))
  // Alle Verstöße auf einmal melden, damit der Agent den ganzen Stapel in einem Versuch korrigieren kann
  const problems = cleaned.flatMap((c, n) => cardProblems(c.front, c.back, c.choices).map(p => `Karte ${n + 1}: ${p}`))
  if (problems.length) throw new OpError(`Keine Karte angelegt. ${problems.join('; ')}`)
  const added: Card[] = cleaned.map(({ front, back, choices }) => {
    return { id: uid(), deckId, front, back, createdAt: now, due, interval: 0, reps: 0, lapses: 0, ...(choices && { choices }) }
  })
  // Neueste zuerst, wie in der App (add() stellt vorne an)
  return { data: withKey(d, 'cards', [...added, ...list<Card>(d, 'cards')]), result: { added: added.length, deck: deck.name } }
}

/** `choices: null` macht aus einer Multiple-Choice-Karte wieder eine normale */
export interface CardPatch { id: string; front?: string; back?: string; choices?: Choice[] | null }

/** Ändert nur Frage, Antwort und Antwortmöglichkeiten. ID, Fälligkeit und Lernstand bleiben, damit der Fortschritt nicht verloren geht. */
export function updateCards(d: Data, inputs: CardPatch[]): Change<{ updated: number }> {
  if (!inputs.length) throw new OpError('Keine Karten angegeben')
  const cards = list<Card>(d, 'cards')
  const next = new Map<string, Card>()
  const problems = inputs.flatMap((i, n) => {
    const old = find(cards, i.id, 'Karte')
    if (next.has(i.id)) return [`Karte ${n + 1}: die ID „${i.id}“ kommt doppelt vor`]
    const front = cleanText(i.front ?? old.front)
    const back = cleanText(i.back ?? old.back)
    const choices = i.choices === null ? undefined : i.choices ? cleanChoiceList(i.choices) : old.choices
    const card: Card = { ...old, front, back, choices }
    if (!choices) delete card.choices
    next.set(i.id, card)
    if (i.front === undefined && i.back === undefined && i.choices === undefined) return [`Karte ${n + 1}: weder Frage noch Antwort angegeben`]
    return cardProblems(front, back, choices).map(p => `Karte ${n + 1}: ${p}`)
  })
  if (problems.length) throw new OpError(`Keine Karte geändert. ${problems.join('; ')}`)
  return { data: withKey(d, 'cards', cards.map(c => next.get(c.id) ?? c)), result: { updated: next.size } }
}

/** Entfernt die Karten samt Lernstand. Fehlt eine ID, wird nichts gelöscht. */
export function deleteCards(d: Data, ids: string[]): Change<{ deleted: { id: string; front: string }[] }> {
  if (!ids.length) throw new OpError('Keine Karten angegeben')
  const cards = list<Card>(d, 'cards')
  const gone = new Set(ids)
  const deleted = [...gone].map(id => ({ id, front: find(cards, id, 'Karte').front }))
  return { data: withKey(d, 'cards', cards.filter(c => !gone.has(c.id))), result: { deleted } }
}
