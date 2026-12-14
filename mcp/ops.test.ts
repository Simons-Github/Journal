import { describe, expect, it } from 'vitest'
import { OpError, addGoal, addProject, addCards, addDeck, addTasks, deleteTask, listDecks, listProjects, listTasks, updateGoal, updateProject, updateTask, type Data, updateCards, deleteCards, addSubject, listSubjects, updateDeck, updateSubject } from './ops.js'

const base = (): Data => ({
  name: 'x',
  areas: [{ id: 'a1', name: 'Gesundheit', icon: '💪' }],
  goals: [{ id: 'g1', title: 'Fit werden', done: false, why: '' }],
  projects: [{ id: 'p1', name: 'Laufen', status: 'To Do', goalId: 'g1' }],
  tasks: [
    { id: 't1', title: 'Schuhe kaufen', done: false, priority: 'Hoch', projectId: 'p1', due: '2020-01-01', createdAt: 'x' },
    { id: 't2', title: 'Plan schreiben', done: true, priority: '', createdAt: 'x', doneAt: 'y' },
    { id: 't3', title: 'Irgendwann', done: false, priority: '', createdAt: 'x' },
  ],
  habitLog: { '2026-01-01': ['h1'] },
})

describe('tasks', () => {
  it('lists open tasks by due date, undated last, with the project name', () => {
    const r = listTasks(base(), {})
    expect(r.tasks.map(t => t.id)).toEqual(['t1', 't3'])
    expect(r.tasks[0].project).toEqual({ id: 'p1', name: 'Laufen' })
  })

  it('filters overdue and by query', () => {
    expect(listTasks(base(), { due: 'overdue' }).tasks.map(t => t.id)).toEqual(['t1'])
    expect(listTasks(base(), { status: 'all', query: 'PLAN' }).tasks.map(t => t.id)).toEqual(['t2'])
  })

  it('adds tasks in the app format without touching other data', () => {
    const d = base()
    const { data, result } = addTasks(d, [{ title: '  Neu  ', due: '2026-12-24', priority: 'Mittel', projectId: 'p1' }])
    const t = (data.tasks as Record<string, unknown>[]).at(-1)!
    expect(t).toMatchObject({ title: 'Neu', done: false, due: '2026-12-24', priority: 'Mittel', projectId: 'p1' })
    expect(typeof t.createdAt).toBe('string')
    expect(result.added[0].id).toBe(t.id)
    expect(data.habitLog).toBe(d.habitLog)
    expect((d.tasks as unknown[]).length).toBe(3) // Eingabe bleibt unverändert
  })

  it('rejects bad input with a readable error', () => {
    expect(() => addTasks(base(), [{ title: 'x', due: '2026-02-31' }])).toThrow(OpError)
    expect(() => addTasks(base(), [{ title: ' ' }])).toThrow('Titel')
    expect(() => addTasks(base(), [{ title: 'x', projectId: 'nope' }])).toThrow('Projekt')
  })

  it('sets and clears doneAt like the app, and null clears optional fields', () => {
    const done = updateTask(base(), { id: 't1', done: true })
    const t = (done.data.tasks as Record<string, unknown>[]).find(x => x.id === 't1')!
    expect(t.done).toBe(true)
    expect(typeof t.doneAt).toBe('string')

    const undone = updateTask(done.data, { id: 't1', done: false, due: null, projectId: null })
    const u = (undone.data.tasks as Record<string, unknown>[]).find(x => x.id === 't1')!
    expect(u).not.toHaveProperty('doneAt')
    expect(u).not.toHaveProperty('due')
    expect(u).not.toHaveProperty('projectId')
  })

  it('deletes only the named task', () => {
    const { data, result } = deleteTask(base(), 't3')
    expect((data.tasks as { id: string }[]).map(t => t.id)).toEqual(['t1', 't2'])
    expect(result.deleted.title).toBe('Irgendwann')
    expect(() => deleteTask(base(), 'zz')).toThrow('Task')
  })
})

describe('projects and goals', () => {
  it('adds a project with a valid area and goal, and counts tasks', () => {
    const { data, result } = addProject(base(), { name: 'Marathon', areaId: 'a1', goalId: 'g1', status: 'Doing' })
    expect(result.project).toMatchObject({ name: 'Marathon', status: 'Doing', areaId: 'a1', goalId: 'g1' })
    expect(listProjects(data).find(p => p.id === 'p1')).toMatchObject({ tasksOpen: 1, tasksDone: 0 })
    expect(() => addProject(base(), { name: 'x', areaId: 'nope' })).toThrow('Bereich')
  })

  it('archives a project and hides it from the default list', () => {
    const { data } = updateProject(base(), { id: 'p1', archived: true, status: 'Done' })
    expect(listProjects(data)).toHaveLength(0)
    expect(listProjects(data, true)).toHaveLength(1)
  })

  it('adds and completes a goal', () => {
    const added = addGoal(base(), { title: 'Buch schreiben', deadline: '2027-03-01', why: 'Weil' })
    expect(added.result.goal).toMatchObject({ done: false, deadline: '2027-03-01', why: 'Weil' })
    const done = updateGoal(added.data, { id: added.result.goal.id, done: true, deadline: null })
    expect((done.data.goals as Record<string, unknown>[]).at(-1)).toMatchObject({ done: true })
    expect((done.data.goals as Record<string, unknown>[]).at(-1)).not.toHaveProperty('deadline')
  })
})

describe('quiz', () => {
  it('creates a deck and adds due cards in the app format, without touching other data', () => {
    const d = base()
    const deck = addDeck(d, { name: ' Anatomie ' })
    expect(deck.result.deck).toMatchObject({ name: 'Anatomie', icon: '🗂️' })
    const withCards = addCards(deck.data, deck.result.deck.id, [{ front: 'Q1', back: 'A1' }, { front: 'Q2', back: 'A2' }])
    expect(withCards.result).toEqual({ added: 2, deck: 'Anatomie' })
    const cards = withCards.data.cards as { front: string; due: string; reps: number; lapses: number; interval: number }[]
    expect(cards.map(c => c.front)).toEqual(['Q1', 'Q2'])
    expect(cards[0]).toMatchObject({ reps: 0, lapses: 0, interval: 0 })
    expect(withCards.data.tasks).toEqual(d.tasks)
    expect(listDecks(withCards.data)).toEqual([expect.objectContaining({ name: 'Anatomie', cards: 2, due: 2 })])
  })

  it('rejects unknown decks, empty names and incomplete cards', () => {
    expect(() => addCards(base(), 'nope', [{ front: 'a', back: 'b' }])).toThrow(OpError)
    expect(() => addDeck(base(), { name: ' ' })).toThrow(OpError)
    const deck = addDeck(base(), { name: 'X' })
    expect(() => addCards(deck.data, deck.result.deck.id, [{ front: 'a', back: ' ' }])).toThrow(OpError)
  })
})

describe('card format rules', () => {
  const add = (front: string, back: string) => {
    const deck = addDeck(base(), { name: 'X' })
    return addCards(deck.data, deck.result.deck.id, [{ front, back }])
  }

  it('accepts a formatted answer and tags quoted as code', () => {
    expect(add('Wo läuft der Citratzyklus ab?', 'In der **Matrix**.\r\n\r\n- Substrat: Acetyl-CoA\r\n- 3 NADH').result.added).toBe(1)
    expect(add('Wofür steht `<div>`?', 'Ein allgemeiner `<div>`-Container, wenn x < y und y > z.').result.added).toBe(1)
  })

  it('accepts dates that merely start with a number and a dot', () => {
    expect(add('Wann war die Wiedervereinigung?', '3. Oktober 1990').result.added).toBe(1)
    expect(() => add('Reihenfolge?', '1. eins\n2. zwei')).toThrow('Kernaussage')
  })

  it.each([
    ['a list without a key answer', '- eins\n- zwei', 'Kernaussage'],
    ['too many list items', 'Kurz.\n\n' + Array.from({ length: 8 }, (_, i) => `- ${i}`).join('\n'), 'Listenpunkte'],
    ['nested lists', 'Kurz.\n\n- a\n  - b', 'verschachtelt'],
    ['HTML', 'Kurz.<br>Neu', 'HTML'],
    ['headings', 'Kurz.\n\n## Titel', 'Überschriften'],
    ['a long first paragraph', 'x'.repeat(250), 'Kernaussage'],
    ['a very long answer', 'Kurz.\n\n' + 'x'.repeat(700), 'aufteilen'],
  ])('rejects %s', (_name, back, message) => {
    expect(() => add('Frage?', back)).toThrow(message)
  })

  it('reports every broken card at once and adds none', () => {
    const deck = addDeck(base(), { name: 'X' })
    expect(() => addCards(deck.data, deck.result.deck.id, [{ front: 'ok', back: 'ok' }, { front: 'a', back: '- x' }, { front: 'b', back: '<b>y</b>' }]))
      .toThrow(/Karte 2: .*Karte 3: /)
  })
})

describe('diagrams in cards', () => {
  const add = (front: string, back: string) => {
    const deck = addDeck(base(), { name: 'X' })
    return addCards(deck.data, deck.result.deck.id, [{ front, back }])
  }
  const diagram = (code: string) => '```mermaid\n' + code + '\n```'

  it('accepts a diagram after the key answer and beside a question, without counting it as text or lists', () => {
    const code = 'flowchart LR\n  A["Zeile<br/>zwei"] --> B\n' + '  B --> C\n'.repeat(40)
    expect(add('Wie läuft es ab?\n\n' + diagram(code), 'In drei Schritten.\n\n' + diagram(code)).result.added).toBe(1)
  })

  it.each([
    ['a diagram first', diagram('flowchart LR\n A-->B'), 'Kernaussage'],
    ['an unclosed block', 'Kurz.\n\n```mermaid\nflowchart LR', 'schließender'],
    ['an unknown type', 'Kurz.\n\n' + diagram('hallo'), 'Typ'],
    ['two diagrams', 'Kurz.\n\n' + diagram('pie') + '\n' + diagram('pie'), 'höchstens ein'],
    ['an image', 'Kurz.\n\n' + diagram('flowchart LR\n A@{ img: "https://x.test/a.png" }'), 'Bilder'],
    ['an init directive', 'Kurz.\n\n' + diagram('flowchart LR\n%%{init: {}}%%\n A-->B'), 'init'],
    ['a huge diagram', 'Kurz.\n\n' + diagram('flowchart LR\n' + 'A-->B\n'.repeat(200)), 'länger als'],
  ])('rejects %s', (_name, back, message) => {
    expect(() => add('Frage?', back)).toThrow(message)
  })
})

describe('updating cards', () => {
  const setup = () => {
    const deck = addDeck(base(), { name: 'X' })
    const added = addCards(deck.data, deck.result.deck.id, [{ front: 'a?', back: 'A' }, { front: 'b?', back: 'B' }])
    const [first, second] = added.data.cards as { id: string }[]
    const studied = { ...first, due: '2030-01-01', reps: 4, stability: 12.5, flagged: true }
    return { data: { ...added.data, cards: [studied, second] }, studied, second }
  }

  it('changes only the text and keeps schedule, order and other cards', () => {
    const { data, studied, second } = setup()
    const out = updateCards(data, [{ id: studied.id, back: ' Neu \r\n' }])
    expect(out.data.cards).toEqual([{ ...studied, back: 'Neu' }, second])
    expect(out.result.updated).toBe(1)
  })

  it('changes nothing if one card breaks the rules', () => {
    const { data, studied, second } = setup()
    expect(() => updateCards(data, [{ id: studied.id, back: 'gut' }, { id: second.id, back: '- Liste' }])).toThrow(/Keine Karte geändert\. Karte 2: /)
  })

  it('deletes only the named cards, counting a repeated id once', () => {
    const { data, studied, second } = setup()
    const out = deleteCards(data, [studied.id, studied.id])
    expect(out.data.cards).toEqual([second])
    expect(out.result.deleted).toEqual([{ id: studied.id, front: 'a?' }])
  })

  it('deletes nothing if one id is unknown', () => {
    const { data, studied } = setup()
    expect(() => deleteCards(data, [studied.id, 'nope'])).toThrow('gibt es nicht')
  })

  it.each([
    ['an unknown id', [{ id: 'nope', back: 'x' }], 'gibt es nicht'],
    ['an empty change', [{ id: 'SELF' }], 'weder Frage noch Antwort'],
    ['the same card twice', [{ id: 'SELF', back: 'x' }, { id: 'SELF', back: 'y' }], 'doppelt'],
  ])('rejects %s', (_name, patches, message) => {
    const { data, studied } = setup()
    expect(() => updateCards(data, patches.map(p => (p.id === 'SELF' ? { ...p, id: studied.id } : p)))).toThrow(message)
  })
})

describe('subjects', () => {
  const school = (): Data => ({ ...base(), areas: [{ id: 'a1', name: 'Gesundheit' }, { id: 'a2', name: 'Schule/Studium' }] })

  it('adds a subject to the study area and groups decks under it', () => {
    const s = addSubject(school(), { name: ' Anatomie ', goalId: 'g1' })
    expect(s.result.subject).toMatchObject({ name: 'Anatomie', areaId: 'a2', goalId: 'g1' })
    const deck = addDeck(s.data, { name: 'Knochen', subjectId: s.result.subject.id })
    expect(listDecks(deck.data)[0].subject).toEqual({ id: s.result.subject.id, name: 'Anatomie' })
    expect(listSubjects(deck.data)).toEqual([expect.objectContaining({ decks: 1, goalId: 'g1', projectId: null })])
  })

  it('uses the study area when it is called „Studium“', () => {
    const d: Data = { ...base(), areas: [{ id: 'a1', name: 'Persönliche Bildung' }, { id: 'a-school', name: 'Studium' }] }
    expect(addSubject(d, { name: 'X' }).result.subject.areaId).toBe('a-school')
  })

  it('links a subject to either a goal or a project', () => {
    const s = addSubject(school(), { name: 'X', goalId: 'g1' })
    const id = s.result.subject.id
    const moved = updateSubject(s.data, { id, projectId: 'p1' })
    expect(moved.result.subject).toMatchObject({ projectId: 'p1' })
    expect(moved.result.subject).not.toHaveProperty('goalId')
    expect(updateSubject(moved.data, { id, projectId: null }).result.subject).not.toHaveProperty('projectId')
    expect(() => updateSubject(s.data, { id, goalId: 'g1', projectId: 'p1' })).toThrow(OpError)
    expect(() => updateSubject(s.data, { id, goalId: 'nope' })).toThrow('Ziel')
  })

  it('moves a deck out of a subject without touching its cards', () => {
    const s = addSubject(school(), { name: 'X' })
    const deck = addDeck(s.data, { name: 'D', subjectId: s.result.subject.id })
    const cards = addCards(deck.data, deck.result.deck.id, [{ front: 'F?', back: 'A' }])
    const out = updateDeck(cards.data, { id: deck.result.deck.id, subjectId: null })
    expect(out.result.deck).not.toHaveProperty('resourceId')
    expect(out.data.cards).toBe(cards.data.cards)
    expect(() => addDeck(s.data, { name: 'D', subjectId: 'nope' })).toThrow('Fach')
  })
})

describe('multiple choice cards', () => {
  const none = [{ text: ' Paris ', correct: false }, { text: 'Rom', correct: false }]
  const withDeck = () => addDeck(base(), { name: 'Quiz' })
  const add = (choices: { text: string; correct: boolean }[], back?: string) => {
    const deck = withDeck()
    return addCards(deck.data, deck.result.deck.id, [{ front: 'Welche?', back, choices }])
  }

  it('accepts none, one or several correct answers without an explanation', () => {
    expect((add(none).data.cards as unknown[])[0]).toMatchObject({ back: '', choices: [{ text: 'Paris', correct: false }, { text: 'Rom', correct: false }] })
    expect(() => add([{ text: 'a', correct: true }, { text: 'b', correct: true }, { text: 'c', correct: false }], 'Weil.')).not.toThrow()
  })

  it.each([
    ['one option', [{ text: 'a', correct: true }], '2 bis 8'],
    ['an empty option', [{ text: 'a', correct: true }, { text: ' ', correct: false }], 'leere'],
    ['duplicates', [{ text: 'a', correct: true }, { text: 'A', correct: false }], 'doppelt'],
    ['a line break', [{ text: 'a\nb', correct: true }, { text: 'c', correct: false }], 'einzelne Zeile'],
  ])('rejects %s', (_, choices, message) => {
    expect(() => add(choices)).toThrow(message)
  })

  it('changes options without touching the schedule and can turn back into a normal card', () => {
    const added = add(none, 'Weil.')
    const old = { ...(added.data.cards as { id: string }[])[0], reps: 3, due: '2030-01-01' }
    const data = { ...added.data, cards: [old] }
    const { id } = old
    const changed = updateCards(data, [{ id, choices: [{ text: 'x', correct: true }, { text: 'y', correct: false }] }])
    expect((changed.data.cards as unknown[])[0]).toMatchObject({ reps: 3, due: '2030-01-01', back: 'Weil.', choices: [{ text: 'x', correct: true }, { text: 'y', correct: false }] })
    const plain = updateCards(changed.data, [{ id, choices: null }])
    expect((plain.data.cards as object[])[0]).not.toHaveProperty('choices')
  })
})

describe('archive', () => {
  const data = {
    resources: [{ id: 'r', name: 'Fach', icon: '' }],
    decks: [{ id: 'd', name: 'Stapel', icon: '', resourceId: 'r', createdAt: '' }],
    cards: [{ id: 'c', deckId: 'd', front: 'F', back: 'A', createdAt: '', due: '2020-01-01', interval: 1, reps: 1, lapses: 0 }],
  }

  it('stops quizzing an archived deck or subject and restores it', () => {
    const deck = updateDeck(data, { id: 'd', archived: true }).data
    expect(listDecks(deck)[0]).toMatchObject({ archived: true, due: 0, cards: 1 })
    expect(listDecks(updateDeck(deck, { id: 'd', archived: false }).data)[0]).toMatchObject({ archived: false, due: 1 })
    expect(listDecks(updateSubject(data, { id: 'r', archived: true }).data)[0]).toMatchObject({ archived: true, due: 0 })
  })
})
