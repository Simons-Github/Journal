/**
 * Kleine, bewusst begrenzte Markdown-Teilmenge für Karteikarten: Absätze, Zeilenumbrüche, flache Listen
 * („- “ und „1. “), **fett**, `Code` und ```mermaid-Diagramme. Alles andere bleibt wörtlich stehen. Aus dem Text selbst entsteht nie HTML
 * (Diagramme zeichnet Mermaid im strengen Modus, src/components/Diagram.tsx),
 * denn Karten können auch von einem Agenten (MCP) stammen. Dieselben Regeln prüft mcp/ops.ts beim Anlegen.
 */
export type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[]; start: number }
  | { kind: 'diagram'; code: string }

export type Inline = { kind: 'text' | 'bold' | 'code'; text: string }

const BULLET = /^\s*[-•]\s+(.*)$/
const NUMBER = /^\s*(\d{1,3})[.)]\s+(.*)$/

export function parseCardText(text: string): Block[] {
  const blocks: Block[] = []
  let open: Block | null = null
  const rows = text.replace(/\r\n?/g, '\n').split('\n')
  // Eine einzelne Zeile wie „3. Oktober 1990“ ist keine Liste: erst mit einer nummerierten Nachbarzeile
  const numbered = (from: number, dir: 1 | -1) => {
    let i = from + dir
    while (i >= 0 && i < rows.length && !rows[i].trim()) i += dir
    return NUMBER.test(rows[i] ?? '')
  }
  let skipTo = -1
  for (const [n, line] of rows.entries()) {
    if (n <= skipTo) continue
    if (/^\s*```mermaid\s*$/i.test(line)) {
      const end = rows.findIndex((l, i) => i > n && /^\s*```\s*$/.test(l))
      // Ohne schließende Zeile bleibt alles als Text stehen
      if (end > 0) {
        blocks.push({ kind: 'diagram', code: rows.slice(n + 1, end).join('\n') })
        open = null
        skipTo = end
        continue
      }
    }
    const bullet = BULLET.exec(line)
    const num = numbered(n, -1) || numbered(n, 1) ? NUMBER.exec(line) : null
    if (!line.trim()) { open = null; continue }
    if (bullet) {
      if (open?.kind !== 'ul') blocks.push(open = { kind: 'ul', items: [] })
      open.items.push(bullet[1])
    } else if (num) {
      if (open?.kind !== 'ol') blocks.push(open = { kind: 'ol', items: [], start: Number(num[1]) })
      open.items.push(num[2])
    } else {
      if (open?.kind !== 'p') blocks.push(open = { kind: 'p', lines: [] })
      open.lines.push(line.trim())
    }
  }
  return blocks
}

/** Zerlegt eine Zeile in Text, **fett** und `Code`. Nicht geschlossene Zeichen bleiben stehen. */
export function parseInline(line: string): Inline[] {
  return line.split(/(`[^`]+`|\*\*(?!\s)(?:[^*]|\*(?!\*))+?\*\*)/).filter(Boolean).map(part => {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return { kind: 'code', text: part.slice(1, -1) }
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return { kind: 'bold', text: part.slice(2, -2) }
    return { kind: 'text', text: part }
  })
}
