import { describe, expect, it } from 'vitest'
import { parseCardText, parseInline } from './cardText'

describe('parseCardText', () => {
  it('separates the core answer from lists and further paragraphs', () => {
    expect(parseCardText('In den **Mitochondrien**.\n\n- Matrix\n- Membran\n\n1. erst\n2. dann\nFazit')).toEqual([
      { kind: 'p', lines: ['In den **Mitochondrien**.'] },
      { kind: 'ul', items: ['Matrix', 'Membran'] },
      { kind: 'ol', items: ['erst', 'dann'], start: 1 },
      { kind: 'p', lines: ['Fazit'] },
    ])
  })

  it('keeps single line breaks of older plain cards and starts a list without a blank line', () => {
    expect(parseCardText('Zeile 1\nZeile 2\n- Punkt')).toEqual([{ kind: 'p', lines: ['Zeile 1', 'Zeile 2'] }, { kind: 'ul', items: ['Punkt'] }])
  })

  it('reads a single numbered line as text, so dates and names stay intact', () => {
    for (const s of ['3. Oktober 1990', '2. Weltkrieg', '1. FC Köln']) expect(parseCardText(s)).toEqual([{ kind: 'p', lines: [s] }])
    expect(parseCardText('1. eins\n2. zwei')).toEqual([{ kind: 'ol', items: ['eins', 'zwei'], start: 1 }])
  })

  it('does not mistake numbers or hyphens inside a sentence for lists', () => {
    expect(parseCardText('7 Halswirbel\n-5 °C\n1.5 Liter')).toEqual([{ kind: 'p', lines: ['7 Halswirbel', '-5 °C', '1.5 Liter'] }])
  })
})

describe('parseInline', () => {
  it('marks bold and code', () => {
    expect(parseInline('a **b** und `c`')).toEqual([
      { kind: 'text', text: 'a ' }, { kind: 'bold', text: 'b' }, { kind: 'text', text: ' und ' }, { kind: 'code', text: 'c' },
    ])
  })

  it('leaves unclosed markers, multiplication, exponents and HTML as plain text', () => {
    for (const s of ['**offen', '2*3*4', 'x ** 2 + y ** 2', '<script>alert(1)</script>']) {
      expect(parseInline(s)).toEqual([{ kind: 'text', text: s }])
    }
  })

  it('does not format inside code', () => {
    expect(parseInline('`a ** b **`')).toEqual([{ kind: 'code', text: 'a ** b **' }])
  })
})

describe('diagrams', () => {
  it('keeps a mermaid block verbatim between text', () => {
    expect(parseCardText('Kern.\n\n```mermaid\nflowchart LR\n  A --> B\n\n  1. x\n```\n- Punkt')).toEqual([
      { kind: 'p', lines: ['Kern.'] },
      { kind: 'diagram', code: 'flowchart LR\n  A --> B\n\n  1. x' },
      { kind: 'ul', items: ['Punkt'] },
    ])
  })

  it('leaves an unclosed block as text', () => {
    expect(parseCardText('```mermaid\nflowchart LR')).toEqual([{ kind: 'p', lines: ['```mermaid', 'flowchart LR'] }])
  })
})
