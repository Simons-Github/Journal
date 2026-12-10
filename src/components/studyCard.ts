import { useSyncExternalStore } from 'react'
import type { AiStudyCard } from '../api'

/**
 * Verbindung zwischen Lernsitzung und Assistent: Die Sitzung meldet die Karte, die gerade zu sehen ist,
 * der Assistent liest sie (Tutor-Tab, Kontext für Kartenänderungen). Außerhalb einer Sitzung: null.
 */
let current: AiStudyCard | null = null
const listeners = new Set<() => void>()

export function setStudyCard(card: AiStudyCard | null) {
  if (JSON.stringify(card) === JSON.stringify(current)) return
  current = card
  listeners.forEach(l => l())
}

export function useStudyCard(): AiStudyCard | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => current,
  )
}

export type AssistantTab = 'tutor' | 'assistant'
const OPEN = 'ai-open'
/** Assistent öffnen (z. B. vom Knopf auf der Karte am Handy) */
export const openAssistant = (tab: AssistantTab) => window.dispatchEvent(new CustomEvent<AssistantTab>(OPEN, { detail: tab }))
export function onOpenAssistant(fn: (tab: AssistantTab) => void) {
  const h = (e: Event) => fn((e as CustomEvent<AssistantTab>).detail)
  window.addEventListener(OPEN, h)
  return () => window.removeEventListener(OPEN, h)
}
