import type { Lang } from './i18n'

/**
 * Aufräumregeln fürs Diktat, ohne KI: Fülllaute fallen weg, gesprochene Befehle werden zu Zeilenumbrüchen und Stichpunkten.
 */
const RULES: Record<Lang, { filler: string; article: string; commands: [string, string][] }> = {
  de: {
    // „um“ ist hier ein Wort und bleibt stehen
    filler: 'ä+h+m*|öh+m*|hm+',
    // „eine neue Zeile in der Tabelle“ ist kein Befehl
    article: 'eine|einer|einen|ein|die|der|den|jede|jeder|jeden',
    commands: [['neuer absatz', '\n\n'], ['neue zeile', '\n'], ['(?:neuer )?stichpunkt', '\n- ']],
  },
  en: {
    filler: 'u+h+m*|u+m+|e+rm+|hm+',
    article: 'a|an|the|every|each',
    commands: [['new paragraph', '\n\n'], ['new line', '\n'], ['(?:new )?bullet point', '\n- ']],
  },
}

// \b kennt keine Umlaute, deshalb Grenzen über Buchstaben
const START = '(?<![\\p{L}\\p{N}-])'
const END = '(?![\\p{L}\\p{N}-])'

const capitalize = (s: string) => s.replace(/((?:^|\n)(?:- )?|[.!?] )(\p{Ll})/gu, (_, before: string, c: string) => before + c.toUpperCase())

export function cleanDictation(text: string, lang: Lang): string {
  const { filler, article, commands } = RULES[lang]
  let out = text.replace(new RegExp(`${START}(?:${filler})${END}[,.…]*`, 'giu'), '')
  for (const [words, insert] of commands) {
    // Satzzeichen davor bleiben (Komma ausgenommen), die vom Erkenner angehängten dahinter fallen weg
    const re = new RegExp(`[ \\t,]*${START}(?<!${START}(?:${article}) )${words}${END}[,.;:!?]*[ \\t]*`, 'giu')
    out = out.replace(re, insert)
  }
  return out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.;:!?])/g, '$1').replace(/^[ \t]+|[ \t]+$/g, '')
}

/** Hängt ein diktiertes Stück an die vorhandene Antwort an */
export function appendDictation(answer: string, spoken: string, lang: Lang): string {
  const piece = cleanDictation(spoken, lang)
  if (!piece) return answer
  const head = piece.startsWith('\n') ? answer.replace(/[ \t,]+$/, '') : answer
  const glue = !head || /\s$/.test(head) || /^[\n,.;:!?]/.test(piece) ? '' : ' '
  // Ein Befehl ganz am Anfang erzeugt keine Leerzeile
  const joined = head ? head + glue + piece : piece.replace(/^\n+/, '')
  // Groß wird nur, was neu dazukommt: am Textanfang, nach Zeilenumbruch, Stichpunkt oder Satzende
  const from = Math.max(0, head.length - 3)
  return joined.slice(0, from) + (from ? capitalize('x' + joined.slice(from)).slice(1) : capitalize(joined))
}
