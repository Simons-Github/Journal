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
  const date = z.string().describe('Date as YYYY-MM-DD')
  const priority = z.enum(ops.PRIORITIES).describe('Priority: Hoch (high), Mittel (medium), Gering (low) or empty')
  const status = z.enum(ops.PROJECT_STATUSES)
  const id = (what: string) => z.string().describe(`ID of the ${what} (from the matching list_* tool)`)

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
    description: 'Lists tasks, open ones by default, sorted by due date. Also returns today’s date.',
    inputSchema: {
      status: z.enum(['open', 'done', 'all']).optional(),
      due: z.enum(['overdue', 'today', 'week', 'none']).optional().describe('week = next 7 days, none = no due date'),
      projectId: z.string().optional(),
      query: z.string().optional().describe('Part of the title'),
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: { readOnlyHint: true },
  }, args => run(() => backend.read(d => ops.listTasks(d, args))))

  s.registerTool('add_tasks', {
    description: 'Creates one or more tasks. Create several in one call (one backup instead of many).',
    inputSchema: {
      tasks: z.array(z.object({ title: z.string(), due: date.optional(), priority: priority.optional(), projectId: z.string().optional() })).min(1).max(100),
    },
  }, ({ tasks }) => run(() => backend.mutate(`${tasks.length} Task(s) angelegt`, d => ops.addTasks(d, tasks))))

  s.registerTool('update_task', {
    description: 'Updates a task. Only the fields you pass change; null removes the due date or project. done=true checks it off.',
    inputSchema: { id: id('task'), title: z.string().optional(), due: date.nullable().optional(), priority: priority.optional(), projectId: z.string().nullable().optional(), done: z.boolean().optional() },
  }, args => run(() => backend.mutate('Task geändert', d => ops.updateTask(d, args))))

  s.registerTool('complete_task', {
    description: 'Checks off a task (done=false reopens it).',
    inputSchema: { id: id('task'), done: z.boolean().optional().describe('Default: true') },
  }, ({ id, done }) => run(() => backend.mutate(done === false ? 'Task wieder geöffnet' : 'Task erledigt', d => ops.updateTask(d, { id, done: done ?? true }))))

  s.registerTool('delete_task', {
    description: 'Permanently deletes a task (recoverable from the backups in the app). When in doubt, check it off instead.',
    inputSchema: { id: id('task') },
    annotations: { destructiveHint: true },
  }, ({ id }) => run(() => backend.mutate('Task gelöscht', d => ops.deleteTask(d, id))))

  s.registerTool('list_projects', {
    description: 'Lists projects with their status and the number of open and completed tasks.',
    inputSchema: { includeArchived: z.boolean().optional() },
    annotations: { readOnlyHint: true },
  }, ({ includeArchived }) => run(() => backend.read(d => ops.listProjects(d, includeArchived))))

  s.registerTool('add_project', {
    description: 'Creates a project, optionally with an area and a goal.',
    inputSchema: { name: z.string(), status: status.optional(), areaId: z.string().optional(), goalId: z.string().optional() },
  }, args => run(() => backend.mutate('Projekt angelegt', d => ops.addProject(d, args))))

  s.registerTool('update_project', {
    description: 'Updates a project (name, status, area, goal) or archives it with archived=true. Projects are never deleted.',
    inputSchema: { id: id('project'), name: z.string().optional(), status: status.optional(), areaId: z.string().nullable().optional(), goalId: z.string().nullable().optional(), archived: z.boolean().optional() },
  }, args => run(() => backend.mutate('Projekt geändert', d => ops.updateProject(d, args))))

  s.registerTool('list_goals', {
    description: 'Lists goals (open ones by default) with deadline, area and number of projects.',
    inputSchema: { includeDone: z.boolean().optional() },
    annotations: { readOnlyHint: true },
  }, ({ includeDone }) => run(() => backend.read(d => ops.listGoals(d, includeDone))))

  s.registerTool('add_goal', {
    description: 'Creates a goal. "why" is the personal reason for it.',
    inputSchema: { title: z.string(), areaId: z.string().optional(), deadline: date.optional(), why: z.string().optional() },
  }, args => run(() => backend.mutate('Ziel angelegt', d => ops.addGoal(d, args))))

  s.registerTool('update_goal', {
    description: 'Updates a goal or checks it off with done=true. null removes the area or deadline.',
    inputSchema: { id: id('goal'), title: z.string().optional(), areaId: z.string().nullable().optional(), deadline: date.nullable().optional(), why: z.string().optional(), done: z.boolean().optional() },
  }, args => run(() => backend.mutate('Ziel geändert', d => ops.updateGoal(d, args))))

  s.registerTool('list_areas', {
    description: 'Lists the life areas (read-only) so projects and goals can be assigned correctly.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => backend.read(ops.listAreas)))

  s.registerTool('list_decks', {
    description: 'Lists flashcard decks with their subject, number of cards and cards due today.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => backend.read(ops.listDecks)))

  s.registerTool('list_cards', {
    description: 'Lists the cards of a deck (question, answer, options for multiple choice, due date). Use it before adding cards to avoid duplicates.',
    inputSchema: { deckId: id('deck'), limit: z.number().int().min(1).max(500).optional() },
    annotations: { readOnlyHint: true },
  }, ({ deckId, limit }) => run(() => backend.read(d => ops.listCards(d, deckId, limit))))

  s.registerTool('add_deck', {
    description: 'Creates a flashcard deck. Fill it with add_cards afterwards.',
    inputSchema: { name: z.string(), icon: z.string().optional().describe('One emoji'), subjectId: z.string().optional().describe('ID of the subject (from list_subjects)') },
  }, args => run(() => backend.mutate('Stapel angelegt', d => ops.addDeck(d, args))))

  s.registerTool('update_deck', {
    description: 'Changes a deck’s name, icon or subject, or archives it: archived=true stops it from being quizzed and keeps all progress, false restores it. subjectId=null removes it from its subject. The cards stay as they are.',
    inputSchema: { id: id('deck'), name: z.string().optional(), icon: z.string().optional().describe('One emoji'), subjectId: z.string().nullable().optional(), archived: z.boolean().optional() },
  }, args => run(() => backend.mutate('Stapel geändert', d => ops.updateDeck(d, args))))

  s.registerTool('list_subjects', {
    description: 'Lists the subjects (also called "Resources" in the app) that group decks, with their linked goal or project.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => backend.read(ops.listSubjects)))

  s.registerTool('add_subject', {
    description: 'Creates a subject, optionally linked to a goal OR a project. Check list_subjects first to avoid duplicates.',
    inputSchema: { name: z.string(), icon: z.string().optional().describe('One emoji'), areaId: z.string().optional().describe('Default: the study area'), goalId: z.string().optional(), projectId: z.string().optional() },
  }, args => run(() => backend.mutate('Fach angelegt', d => ops.addSubject(d, args))))

  s.registerTool('update_subject', {
    description: 'Changes a subject’s name, icon or link, or archives it: archived=true stops all its decks from being quizzed and keeps all progress, false restores it. goalId replaces a linked project and vice versa; null removes the link.',
    inputSchema: { id: id('subject'), name: z.string().optional(), icon: z.string().optional().describe('One emoji'), goalId: z.string().nullable().optional(), projectId: z.string().nullable().optional(), archived: z.boolean().optional() },
  }, args => run(() => backend.mutate('Fach geändert', d => ops.updateSubject(d, args))))

  const cardFront = z.string().max(ops.CARD_LIMITS.front + ops.CARD_LIMITS.diagram + 20).describe('One unambiguous question')
  const cardBack = z.string().max(ops.CARD_LIMITS.back + ops.CARD_LIMITS.diagram + 20).describe('Key answer, then optionally a blank line and a short list (Markdown: **bold**, `code`, "- ", "1. ")')

  const cardChoices = z.array(z.object({
    text: z.string().max(ops.CARD_LIMITS.choice).describe('One answer option, a single line'),
    correct: z.boolean(),
  })).min(ops.CARD_LIMITS.minChoices).max(ops.CARD_LIMITS.maxChoices)

  s.registerTool('add_cards', {
    description: `Adds flashcards to a deck. The cards are due immediately; add several in one call.

Language: use the one the user asked for, or the one that material, request and existing cards share. If it is unclear, ask the user before writing the cards, as a clickable choice if your client offers one.

Rules for good, readable cards (violations of length and format are rejected):
1. A card asks exactly one thing. Prefer splitting lists and sets into several cards.
2. The question is unambiguous and understandable without context.
3. The answer starts with the key point as a short sentence or term (the learner compares against it). Question and key point: at most ${ops.CARD_LIMITS.front} and ${ops.CARD_LIMITS.core} characters; the whole answer at most ${ops.CARD_LIMITS.back}.
4. Optionally follow with a blank line and details: at most ${ops.CARD_LIMITS.listItems} flat items with "- " (sequences with "1. "), each short. A mnemonic or example goes in its own short paragraph.
5. Bold only the **key term**; put formulas, commands and code in \`backticks\`. No HTML, headings, tables or nested lists.
6. Only if it helps understanding (processes, states, relations): a small Mermaid diagram in a \`\`\`mermaid block, at most one per question and per answer, at most ${ops.CARD_LIMITS.diagram} characters and ideally up to 8 nodes. In the answer it comes after the key point. No images, click commands or %%{init}%%. A diagram in the question must not give away the answer.

Multiple choice: pass \`choices\` (${ops.CARD_LIMITS.minChoices} to ${ops.CARD_LIMITS.maxChoices} options, at most ${ops.CARD_LIMITS.choice} characters each). None, one or several may be \`correct: true\`. \`back\` is then an optional explanation with the same rules. The correct options must not be recognisable by length or wording. The app shuffles the order, so no references like "A and B" or "all of the above".

Example
front: Where does the citric acid cycle take place?
back: In the **matrix** of the mitochondria.\n\n- Substrate: acetyl-CoA\n- Yield per turn: 3 NADH, 1 FADH₂, 1 GTP`,
    inputSchema: {
      deckId: id('deck'),
      cards: z.array(z.object({
        front: cardFront,
        back: cardBack.optional().describe('Required without choices. Key answer, then optionally a blank line and a short list (Markdown: **bold**, `code`, "- ", "1. ")'),
        choices: cardChoices.optional().describe('Only for multiple-choice cards'),
      })).min(1).max(100),
    },
  }, ({ deckId, cards }) => run(() => backend.mutate(`${cards.length} Karte(n) angelegt`, d => ops.addCards(d, deckId, cards))))

  s.registerTool('update_cards', {
    description: 'Changes the question, answer or options of existing cards; IDs from list_cards. Due date and learning progress are kept. The same rules as for add_cards apply; if any card violates one, no card is changed. Change several cards in one call.',
    inputSchema: {
      cards: z.array(z.object({ id: z.string().describe('ID of the card (from list_cards)'), front: cardFront.optional(), back: cardBack.optional(), choices: cardChoices.nullable().optional().describe('Replaces all options; null turns it back into a normal card') })).min(1).max(100),
    },
    annotations: { destructiveHint: true },
  }, ({ cards }) => run(() => backend.mutate(`${cards.length} Karte(n) geändert`, d => ops.updateCards(d, cards))))

  s.registerTool('delete_cards', {
    description: 'Permanently deletes flashcards including their learning progress (recoverable from the backups in the app); IDs from list_cards. Only delete cards the user asked to remove; if unsure which, name them and ask first. To fix a card, use update_cards, which keeps the progress. Delete several in one call; if any ID is unknown, no card is deleted.',
    inputSchema: { ids: z.array(z.string().describe('ID of the card (from list_cards)')).min(1).max(100) },
    annotations: { destructiveHint: true },
  }, ({ ids }) => run(() => backend.mutate(`${ids.length} Karte(n) gelöscht`, d => ops.deleteCards(d, ids))))
}
