import { Fragment, ReactNode } from 'react'
import { Block, parseCardText, parseInline } from '../cardText'
import { Diagram } from './Diagram'

const inline = (text: string): ReactNode => parseInline(text).map((p, i) =>
  p.kind === 'bold' ? <strong key={i}>{p.text}</strong> : p.kind === 'code' ? <code key={i}>{p.text}</code> : <Fragment key={i}>{p.text}</Fragment>)

function block(b: Block, key: number) {
  if (b.kind === 'diagram') return <Diagram key={key} code={b.code} />
  if (b.kind === 'p') return <p key={key}>{b.lines.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l)}</Fragment>)}</p>
  const List = b.kind === 'ol' ? 'ol' : 'ul'
  return <List key={key} start={b.kind === 'ol' ? b.start : undefined}>{b.items.map((t, i) => <li key={i}>{inline(t)}</li>)}</List>
}

/** Kartentext anzeigen: der erste Absatz ist die Kernaussage, alles danach Erläuterung */
export function CardText({ text, className = '' }: { text: string; className?: string }) {
  const [first, ...rest] = parseCardText(text)
  return (
    <div className={`card-text ${className}`}>
      {first && <div className={first.kind === 'p' ? 'card-core' : 'card-detail'}>{block(first, 0)}</div>}
      {rest.length > 0 && <div className="card-detail">{rest.map(block)}</div>}
    </div>
  )
}
