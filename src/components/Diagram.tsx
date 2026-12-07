import { useEffect, useState } from 'react'
import { t as tr } from '../i18n'

/** Dunkel oder hell, wie die Seite gerade aussieht (Wahl in der App, sonst System) */
function useDark() {
  const query = '(prefers-color-scheme: dark)'
  const read = () => {
    const chosen = document.documentElement.dataset.theme
    return chosen ? chosen === 'dark' : window.matchMedia(query).matches
  }
  const [dark, setDark] = useState(read)
  useEffect(() => {
    const update = () => setDark(read())
    const media = window.matchMedia(query)
    media.addEventListener('change', update)
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => { media.removeEventListener('change', update); observer.disconnect() }
  }, [])
  return dark
}

let count = 0
// Mermaid hat eine globale Konfiguration, deshalb nacheinander zeichnen
let chain: Promise<unknown> = Promise.resolve()

async function draw(code: string, dark: boolean): Promise<string> {
  // Bilder würden fremde Adressen laden; Karten können von einem Agenten stammen
  if (/<img|\bimg\s*:/i.test(code)) throw new Error('image')
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false,
    flowchart: { htmlLabels: false }, theme: dark ? 'dark' : 'neutral', fontFamily: 'inherit',
    // Diese Werte darf ein Diagramm nicht per %%{init}%% überschreiben
    secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'themeCSS', 'themeVariables', 'fontFamily'],
  })
  return (await mermaid.render(`diagram-${++count}`, code)).svg
}

/** Mermaid-Diagramm; die Bibliothek wird erst geladen, wenn eine Karte sie braucht */
export function Diagram({ code }: { code: string }) {
  const dark = useDark()
  const [result, setResult] = useState<{ code: string; svg?: string } | null>(null)
  useEffect(() => {
    let current = true
    const next = chain.then(() => draw(code, dark))
    chain = next.catch(() => {})
    next.then(svg => { if (current) setResult({ code, svg }) }, () => { if (current) setResult({ code }) })
    return () => { current = false }
  }, [code, dark])

  // Beim Kartenwechsel nie das Diagramm der vorigen Karte zeigen (es könnte die Antwort verraten)
  if (result?.code !== code) return <div className="diagram diagram-loading" />
  if (!result.svg) return <div className="diagram-error"><p>{tr('Das Diagramm lässt sich nicht zeichnen:')}</p><pre>{code}</pre></div>
  return <div className="diagram" role="img" aria-label={tr('Diagramm')} dangerouslySetInnerHTML={{ __html: result.svg }} />
}
