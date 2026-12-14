import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activeCards, emptyDB, goalProgress, habitRate, newTask, normalize, projectStats, quizSubjects, removeSubject, studyArea, subjectLink, type DB, type Project } from './store'

const project = (id: string, p: Partial<Project> = {}): Project => ({ id, name: id, status: 'Doing', ...p })

function db(p: Partial<DB>): DB {
  return { ...emptyDB(), habits: [], ...p }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 5, 10, 12, 0))
})
afterEach(() => { vi.useRealTimers() })

describe('projectStats', () => {
  it('derives progress and overdue tasks from the project tasks', () => {
    const d = db({
      projects: [project('p1')],
      tasks: [
        newTask({ projectId: 'p1', done: true }),
        newTask({ projectId: 'p1', done: true }),
        newTask({ projectId: 'p1', due: '2026-06-09' }), // overdue
        newTask({ projectId: 'p1', due: '2026-06-10' }), // due today, not overdue
        newTask({ projectId: 'p1', due: '2026-06-01', done: true }), // done, so not overdue
        newTask({ projectId: 'other', done: true }),
      ],
    })
    expect(projectStats(d, 'p1')).toEqual({ total: 5, done: 3, overdue: 1, progress: 60 })
  })

  it('is 0 % without tasks and 100 % once the project is done', () => {
    const d = db({ projects: [project('empty'), project('finished', { status: 'Done' })], tasks: [newTask({ projectId: 'finished' })] })
    expect(projectStats(d, 'empty').progress).toBe(0)
    expect(projectStats(d, 'finished').progress).toBe(100)
  })
})

describe('goalProgress', () => {
  it('averages the progress of the projects linked to a goal', () => {
    const d = db({
      projects: [project('a', { goalId: 'g' }), project('b', { goalId: 'g', status: 'Done' }), project('c', { goalId: 'other', status: 'Done' })],
      tasks: [newTask({ projectId: 'a', done: true }), newTask({ projectId: 'a' }), newTask({ projectId: 'a' })],
    })
    // a: 1 of 3 = 33 %, b: done = 100 % → 67 %
    expect(goalProgress(d, 'g')).toBe(67)
  })

  it('is 0 without linked projects', () => {
    expect(goalProgress(db({}), 'g')).toBe(0)
  })
})

describe('habitRate', () => {
  const habits: DB['habits'] = [
    { id: 'h1', name: 'Sport', icon: '', kind: 'good' },
    { id: 'h2', name: 'Lesen', icon: '', kind: 'good' },
    { id: 'h3', name: 'Alt', icon: '', kind: 'good', archived: true },
    { id: 'h4', name: 'Doomscrolling', icon: '', kind: 'bad' },
  ]

  it('counts only active good habits', () => {
    const d = db({ habits, habitLog: { '2026-06-10': ['h1', 'h3', 'h4', 'deleted'] } })
    expect(habitRate(d, '2026-06-10')).toBe(50)
    expect(habitRate(d, '2026-06-09')).toBe(0)
  })

  it('is 0 when there are no good habits', () => {
    expect(habitRate(db({ habitLog: { '2026-06-10': ['x'] } }), '2026-06-10')).toBe(0)
  })
})

describe('normalize', () => {
  it('falls back to defaults for anything that is not an object', () => {
    for (const input of [null, undefined, 42, 'x', []]) {
      const d = normalize(input)
      expect(Array.isArray(d.tasks)).toBe(true)
      expect(typeof d.habitLog).toBe('object')
    }
  })

  it('replaces fields of the wrong type and drops broken list entries', () => {
    const d = normalize({ name: 5, tasks: 'oops', habitLog: [], notes: [null, 3, { id: 'n1' }], cycleStart: '2026-01-05' })
    expect(d.tasks).toEqual([])
    expect(d.habitLog).toEqual({})
    expect(d.notes).toEqual([{ id: 'n1' }])
    expect(typeof d.name).toBe('string')
    expect(d.cycleStart).toBe('2026-01-05')
  })
})

describe('normalize', () => {
  it('gives workspaces saved before the quiz feature empty decks and cards', () => {
    const old = { ...emptyDB() } as Partial<DB>
    delete old.decks; delete old.cards
    const d = normalize(old)
    expect(d.decks).toEqual([])
    expect(d.cards).toEqual([])
  })
})

describe('subjects', () => {
  const areas = [{ id: 'health', name: 'Gesundheit', icon: '🍏' }, { id: 'school', name: 'Schule/Studium', icon: '🎓' }]
  const subject = (id: string, p = {}) => ({ id, name: id, icon: '📘', ...p })
  const deck = (id: string, resourceId?: string) => ({ id, name: id, icon: '🗂️', createdAt: 'x', resourceId })

  it('shows study subjects and any resource with decks or a link in the quiz', () => {
    const d = db({
      areas,
      goals: [{ id: 'g', title: 'Klausur', done: false, why: '' }],
      resources: [subject('study', { areaId: 'school' }), subject('decked'), subject('linked', { goalId: 'g' }), subject('hobby', { areaId: 'health' }), subject('stale', { goalId: 'deleted' })],
      decks: [deck('k', 'decked')],
    })
    expect(quizSubjects(d).map(r => r.id)).toEqual(['study', 'decked', 'linked'])
    expect(subjectLink(d, d.resources[2])).toEqual({ kind: 'goal', id: 'g', title: 'Klausur' })
    expect(subjectLink(d, d.resources[4])).toBeUndefined()
  })

  it('finds the study area by id or name, also when it is called „Studium“', () => {
    const area = (id: string, name: string) => ({ id, name, icon: '🎓' })
    const first = area('x', 'Persönliche Bildung')
    expect(studyArea(db({ areas: [first, area('a-school', 'Lernen')] }))?.id).toBe('a-school')
    expect(studyArea(db({ areas: [first, area('y', 'Studium')] }))?.id).toBe('y')
    expect(studyArea(db({ areas: [first, area('z', 'Community')] }))?.id).toBe('x')
  })

  it('keeps decks and cards when a subject is deleted', () => {
    const d = db({
      resources: [subject('s')],
      decks: [deck('k', 's'), deck('other', 'o')],
      cards: [{ id: 'c', deckId: 'k', front: 'F', back: 'A', createdAt: 'x', due: '2026-06-10', interval: 0, reps: 0, lapses: 0 }],
    })
    removeSubject(d, 's')
    expect(d.resources).toEqual([])
    expect(d.decks.map(k => k.resourceId)).toEqual([undefined, 'o'])
    expect(d.cards).toHaveLength(1)
  })
})

describe('archive', () => {
  const data = () => normalize({
    areas: [{ id: 'a-school', name: 'Studium', icon: '' }],
    resources: [{ id: 'r', name: 'Alt', icon: '', areaId: 'a-school' }],
    decks: [{ id: 'd1', name: 'A', icon: '', resourceId: 'r', createdAt: '' }, { id: 'd2', name: 'B', icon: '', createdAt: '' }],
    cards: [{ id: 'c1', deckId: 'd1' }, { id: 'c2', deckId: 'd2' }, { id: 'c3', deckId: 'd2', archived: true }],
  })
  const ids = (d: DB) => activeCards(d).map(c => c.id)

  it('leaves out archived cards, decks and everything in an archived subject', () => {
    const d = data()
    expect(ids(d)).toEqual(['c1', 'c2'])
    d.decks[1].archived = true
    expect(ids(d)).toEqual(['c1'])
    d.resources[0].archived = true
    expect(ids(d)).toEqual([])
    expect(quizSubjects(d)).toEqual([])
  })

  it('restores the previous state, keeping what was archived on its own', () => {
    const d = data()
    d.resources[0].archived = true
    d.resources[0].archived = false
    expect(ids(d)).toEqual(['c1', 'c2'])
  })
})
