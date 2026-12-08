import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import * as ops from './ops.js'

/** Wo der Workspace liegt: per HTTP (lokaler stdio-Server) oder direkt in der Datenbank (Remote-Endpunkt) */
export interface Backend {
  read<R>(fn: (d: ops.Data) => R): Promise<R>
  /** Laden → ändern → mit Versionsprüfung speichern (nie mit force); vorher entsteht eine Sicherung */
  mutate<R>(label: string, fn: (d: ops.Data) => ops.Change<R>): Promise<R>
}

/** Die Werkzeuge für Claude: Tasks, Projekte, Ziele, Fächer und Karteikarten */
export function registerTools(s: McpServer, backend: Backend) {
  const date = z.string().describe('Datum im Format JJJJ-MM-TT')
  const priority = z.enum(ops.PRIORITIES).describe('Priorität: Hoch, Mittel, Gering oder leer')
  const status = z.enum(ops.PROJECT_STATUSES)
  const id = (what: string) => z.string().describe(`ID des ${what} (aus der jeweiligen list_*-Abfrage)`)

  type Out = { content: { type: 'text'; text: string }[]; isError?: boolean }
  const ok = (v: unknown): Out => ({ content: [{ type: 'text', text: JSON.stringify(v, null, 2) }] })
  async function run(fn: () => Promise<unknown>): Promise<Out> {
    try { return ok(await fn()) } catch (e) {
      if (e instanceof ops.OpError) return { content: [{ type: 'text', text: e.message }], isError: true }
      console.error(e) // Technische Fehler nicht an den Client weiterreichen
      return { content: [{ type: 'text', text: 'Interner Fehler – bitte später erneut versuchen.' }], isError: true }
    }
  }

  s.registerTool('list_tasks', {
    description: 'Listet Tasks, standardmäßig die offenen, nach Fälligkeit sortiert. Liefert auch das heutige Datum.',
    inputSchema: {
      status: z.enum(['open', 'done', 'all']).optional(),
      due: z.enum(['overdue', 'today', 'week', 'none']).optional().describe('overdue = überfällig, week = nächste 7 Tage, none = ohne Datum'),
      projectId: z.string().optional(),
      query: z.string().optional().describe('Teil des Titels'),
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: { readOnlyHint: true },
  }, args => run(() => backend.read(d => ops.listTasks(d, args))))

  s.registerTool('add_tasks', {
    description: 'Legt einen oder mehrere Tasks an. Mehrere Tasks bitte in einem Aufruf anlegen (eine Sicherung statt vieler).',
    inputSchema: {
      tasks: z.array(z.object({ title: z.string(), due: date.optional(), priority: priority.optional(), projectId: z.string().optional() })).min(1).max(100),
    },
  }, ({ tasks }) => run(() => backend.mutate(`${tasks.length} Task(s) angelegt`, d => ops.addTasks(d, tasks))))

  s.registerTool('update_task', {
    description: 'Ändert einen Task. Nur übergebene Felder ändern sich; null entfernt Fälligkeit oder Projekt. done=true hakt ihn ab.',
    inputSchema: { id: id('Tasks'), title: z.string().optional(), due: date.nullable().optional(), priority: priority.optional(), projectId: z.string().nullable().optional(), done: z.boolean().optional() },
  }, args => run(() => backend.mutate('Task geändert', d => ops.updateTask(d, args))))

  s.registerTool('complete_task', {
    description: 'Hakt einen Task ab (oder nimmt das Abhaken mit done=false zurück).',
    inputSchema: { id: id('Tasks'), done: z.boolean().optional().describe('Standard: true') },
  }, ({ id, done }) => run(() => backend.mutate(done === false ? 'Task wieder geöffnet' : 'Task erledigt', d => ops.updateTask(d, { id, done: done ?? true }))))

  s.registerTool('delete_task', {
    description: 'Löscht einen Task endgültig (über die Sicherungen in der App wiederherstellbar). Im Zweifel lieber abhaken.',
    inputSchema: { id: id('Tasks') },
    annotations: { destructiveHint: true },
  }, ({ id }) => run(() => backend.mutate('Task gelöscht', d => ops.deleteTask(d, id))))

  s.registerTool('list_projects', {
    description: 'Listet Projekte mit Status und Anzahl offener und erledigter Tasks.',
    inputSchema: { includeArchived: z.boolean().optional() },
    annotations: { readOnlyHint: true },
  }, ({ includeArchived }) => run(() => backend.read(d => ops.listProjects(d, includeArchived))))

  s.registerTool('add_project', {
    description: 'Legt ein Projekt an, optional mit Bereich und Ziel.',
    inputSchema: { name: z.string(), status: status.optional(), areaId: z.string().optional(), goalId: z.string().optional() },
  }, args => run(() => backend.mutate('Projekt angelegt', d => ops.addProject(d, args))))

  s.registerTool('update_project', {
    description: 'Ändert ein Projekt (Name, Status, Bereich, Ziel) oder archiviert es mit archived=true. Projekte werden nicht gelöscht.',
    inputSchema: { id: id('Projekts'), name: z.string().optional(), status: status.optional(), areaId: z.string().nullable().optional(), goalId: z.string().nullable().optional(), archived: z.boolean().optional() },
  }, args => run(() => backend.mutate('Projekt geändert', d => ops.updateProject(d, args))))

  s.registerTool('list_goals', {
    description: 'Listet Ziele (standardmäßig nur offene) mit Deadline, Bereich und Anzahl der Projekte.',
    inputSchema: { includeDone: z.boolean().optional() },
    annotations: { readOnlyHint: true },
  }, ({ includeDone }) => run(() => backend.read(d => ops.listGoals(d, includeDone))))

  s.registerTool('add_goal', {
    description: 'Legt ein Ziel an. „why“ ist die persönliche Begründung.',
    inputSchema: { title: z.string(), areaId: z.string().optional(), deadline: date.optional(), why: z.string().optional() },
  }, args => run(() => backend.mutate('Ziel angelegt', d => ops.addGoal(d, args))))

  s.registerTool('update_goal', {
    description: 'Ändert ein Ziel oder hakt es mit done=true ab. null entfernt Bereich oder Deadline.',
    inputSchema: { id: id('Ziels'), title: z.string().optional(), areaId: z.string().nullable().optional(), deadline: date.nullable().optional(), why: z.string().optional(), done: z.boolean().optional() },
  }, args => run(() => backend.mutate('Ziel geändert', d => ops.updateGoal(d, args))))

  s.registerTool('list_areas', {
    description: 'Listet die Lebensbereiche (nur lesen), damit Projekte und Ziele richtig zugeordnet werden.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => backend.read(ops.listAreas)))

  s.registerTool('list_decks', {
    description: 'Listet Karteikarten-Stapel mit Fach, Anzahl der Karten und der heute fälligen.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => backend.read(ops.listDecks)))

  s.registerTool('list_cards', {
    description: 'Listet die Karten eines Stapels (Frage, Antwort, bei Multiple Choice die Antwortmöglichkeiten, Fälligkeit). Vor dem Anlegen neuer Karten nutzen, um Dubletten zu vermeiden.',
    inputSchema: { deckId: id('Stapels'), limit: z.number().int().min(1).max(500).optional() },
    annotations: { readOnlyHint: true },
  }, ({ deckId, limit }) => run(() => backend.read(d => ops.listCards(d, deckId, limit))))

  s.registerTool('add_deck', {
    description: 'Legt einen Karteikarten-Stapel an. Danach mit add_cards füllen.',
    inputSchema: { name: z.string(), icon: z.string().optional().describe('Ein Emoji'), subjectId: z.string().optional().describe('ID des Fachs (aus list_subjects)') },
  }, args => run(() => backend.mutate('Stapel angelegt', d => ops.addDeck(d, args))))

  s.registerTool('update_deck', {
    description: 'Ändert Name, Symbol oder Fach eines Stapels; subjectId=null nimmt ihn aus dem Fach. Die Karten bleiben unverändert.',
    inputSchema: { id: id('Stapels'), name: z.string().optional(), icon: z.string().optional().describe('Ein Emoji'), subjectId: z.string().nullable().optional() },
  }, args => run(() => backend.mutate('Stapel geändert', d => ops.updateDeck(d, args))))

  s.registerTool('list_subjects', {
    description: 'Listet die Fächer (in der App auch „Resources“), die mehrere Stapel zusammenfassen, mit verknüpftem Ziel oder Projekt.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => backend.read(ops.listSubjects)))

  s.registerTool('add_subject', {
    description: 'Legt ein Fach an, optional mit Ziel ODER Projekt. Vorher list_subjects prüfen, um Dubletten zu vermeiden.',
    inputSchema: { name: z.string(), icon: z.string().optional().describe('Ein Emoji'), areaId: z.string().optional().describe('Standard: Studienbereich'), goalId: z.string().optional(), projectId: z.string().optional() },
  }, args => run(() => backend.mutate('Fach angelegt', d => ops.addSubject(d, args))))

  s.registerTool('update_subject', {
    description: 'Ändert Name, Symbol oder Verknüpfung eines Fachs. goalId ersetzt ein verknüpftes Projekt und umgekehrt; null entfernt die Verknüpfung.',
    inputSchema: { id: id('Fachs'), name: z.string().optional(), icon: z.string().optional().describe('Ein Emoji'), goalId: z.string().nullable().optional(), projectId: z.string().nullable().optional() },
  }, args => run(() => backend.mutate('Fach geändert', d => ops.updateSubject(d, args))))

  const cardFront = z.string().max(ops.CARD_LIMITS.front + ops.CARD_LIMITS.diagram + 20).describe('Eine eindeutige Frage')
  const cardBack = z.string().max(ops.CARD_LIMITS.back + ops.CARD_LIMITS.diagram + 20).describe('Kernaussage, dann optional Leerzeile und kurze Liste (Markdown: **fett**, `Code`, „- “, „1. “)')

  const cardChoices = z.array(z.object({
    text: z.string().max(ops.CARD_LIMITS.choice).describe('Eine Antwortmöglichkeit, eine Zeile'),
    correct: z.boolean(),
  })).min(ops.CARD_LIMITS.minChoices).max(ops.CARD_LIMITS.maxChoices)

  s.registerTool('add_cards', {
    description: `Fügt einem Stapel Karteikarten hinzu. Die Karten sind sofort zum Lernen fällig; mehrere in einem Aufruf anlegen.

Regeln für gute, gut lesbare Karten (Verstöße gegen Länge und Format werden abgelehnt):
1. Eine Karte fragt genau eine Sache ab. Aufzählungen und Mengen lieber auf mehrere Karten aufteilen.
2. Die Frage ist eindeutig und ohne Kontext verständlich.
3. Die Antwort beginnt mit der Kernaussage in einem kurzen Satz oder Begriff (die liest der Lernende zum Vergleichen).
4. Optional danach eine Leerzeile und Details: höchstens ${ops.CARD_LIMITS.listItems} flache Punkte mit „- “ (Reihenfolgen mit „1. “), jeder Punkt kurz. Ein Merksatz oder Beispiel in einem eigenen kurzen Absatz.
5. Nur den Schlüsselbegriff **fett**; Formeln, Befehle und Code in \`Backticks\`. Kein HTML, keine Überschriften, Tabellen oder verschachtelten Listen.
6. Nur wenn es das Verständnis verbessert (Abläufe, Zustände, Beziehungen): ein kleines Mermaid-Diagramm in einem \`\`\`mermaid-Block, höchstens eines je Frage und je Antwort, höchstens ${ops.CARD_LIMITS.diagram} Zeichen und am besten bis 8 Knoten. In der Antwort steht es nach der Kernaussage. Keine Bilder, click-Befehle oder %%{init}%%. Ein Diagramm in der Frage darf die Antwort nicht verraten.

Multiple Choice: mit \`choices\` (${ops.CARD_LIMITS.minChoices} bis ${ops.CARD_LIMITS.maxChoices} Möglichkeiten, je höchstens ${ops.CARD_LIMITS.choice} Zeichen). Keine, eine oder mehrere dürfen \`correct: true\` sein. \`back\` ist dann eine optionale Erklärung mit denselben Regeln. Die richtigen Antworten dürfen nicht an Länge oder Wortwahl erkennbar sein. Die App mischt die Reihenfolge, also keine Verweise wie „A und B“ oder „alle oben genannten“.

Beispiel
front: Wo läuft der Citratzyklus ab?
back: In der **Matrix** der Mitochondrien.\n\n- Substrat: Acetyl-CoA\n- Ausbeute je Runde: 3 NADH, 1 FADH₂, 1 GTP`,
    inputSchema: {
      deckId: id('Stapels'),
      cards: z.array(z.object({
        front: cardFront,
        back: cardBack.optional().describe('Pflicht ohne choices. Kernaussage, dann optional Leerzeile und kurze Liste (Markdown: **fett**, `Code`, „- “, „1. “)'),
        choices: cardChoices.optional().describe('Nur für Multiple-Choice-Karten'),
      })).min(1).max(100),
    },
  }, ({ deckId, cards }) => run(() => backend.mutate(`${cards.length} Karte(n) angelegt`, d => ops.addCards(d, deckId, cards))))

  s.registerTool('update_cards', {
    description: 'Ändert Frage, Antwort oder Antwortmöglichkeiten bestehender Karten; IDs aus list_cards. Fälligkeit und Lernfortschritt bleiben. Es gelten dieselben Regeln wie bei add_cards; bei einem Verstoß wird keine Karte geändert. Mehrere Karten in einem Aufruf ändern.',
    inputSchema: {
      cards: z.array(z.object({ id: z.string().describe('ID der Karte (aus list_cards)'), front: cardFront.optional(), back: cardBack.optional(), choices: cardChoices.nullable().optional().describe('Ersetzt alle Antwortmöglichkeiten; null macht daraus wieder eine normale Karte') })).min(1).max(100),
    },
    annotations: { destructiveHint: true },
  }, ({ cards }) => run(() => backend.mutate(`${cards.length} Karte(n) geändert`, d => ops.updateCards(d, cards))))
}
