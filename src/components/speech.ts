import { useSyncExternalStore } from 'react'
import { ApiError, api } from '../api'
import { locale } from '../i18n'

/**
 * Vorlesen für den Tutor (auf Knopfdruck, nach einer Spracheingabe automatisch). Mit Google-Cloud- oder Gemini-Key spricht eine natürliche Stimme (Server, /ai/speak),
 * sonst die beste Stimme, die der Browser bzw. das System anbietet.
 */

// ---------- Stimmen des Browsers ----------
const canSynth = () => typeof window !== 'undefined' && 'speechSynthesis' in window
let voices: SpeechSynthesisVoice[] = []
/** Chrome liefert die Stimmen erst nach „voiceschanged“; vorher wäre die Liste leer */
export function loadVoices() {
  if (!canSynth()) return
  const read = () => { const v = window.speechSynthesis.getVoices(); if (v.length) voices = v }
  read()
  window.speechSynthesis.addEventListener?.('voiceschanged', read)
}

/** Natürlich klingende Stimmen zuerst: neuronale/Online-Stimmen und die Premium-Stimmen von Apple */
const GOOD = [/premium/i, /enhanced|erweitert/i, /natural|neural/i, /online/i, /google/i, /siri/i]
/** Eloquence-Stimmen (Eddy, Flo, Grandma …) klingen sehr mechanisch */
const ELOQUENCE = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i
const BAD = [/compact|kompakt/i, /espeak/i, ELOQUENCE, /novelty|bad news|bells|bubbles|cellos|organ|whisper|zarvox|trinoids|albert|jester|superstar|wobble|bahh|boing/i]
export function voiceScore(v: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>, lang: string): number {
  const vl = v.lang.replace('_', '-')
  if (!vl.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase())) return -Infinity
  let s = vl === lang ? 5 : 0
  GOOD.forEach((re, i) => { if (re.test(v.name)) s += 40 - i * 4 })
  if (BAD.some(re => re.test(v.name))) s -= 100
  return s
}
export function bestVoice<V extends Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>>(list: V[], lang: string): V | null {
  let best: V | null = null, top = -Infinity
  for (const v of list) { const s = voiceScore(v, lang); if (s > top) { top = s; best = v } }
  return Number.isFinite(top) ? best : null
}

// ---------- Was gerade vorgelesen wird (für den Knopf „Anhören“/„Stopp“) ----------
export type Speaking = { id: string; phase: 'loading' | 'playing' } | null
let now: Speaking = null
const nowListeners = new Set<() => void>()
const setNow = (n: Speaking) => { now = n; nowListeners.forEach(l => l()) }
export const speakingNow = () => now
export function useSpeaking(): Speaking {
  return useSyncExternalStore(l => { nowListeners.add(l); return () => { nowListeners.delete(l) } }, speakingNow)
}
const doneWith = (id: string) => { if (now?.id === id) setNow(null) }

function speakBrowser(text: string, id: string) {
  if (!canSynth() || !text.trim()) return doneWith(id)
  const synth = window.speechSynthesis
  synth.cancel()
  if (!voices.length) voices = synth.getVoices()
  const lang = locale()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = lang
  u.voice = bestVoice(voices, lang)
  // Etwas ruhiger als der Standard wirkt weniger mechanisch
  u.rate = 0.96
  u.onend = u.onerror = () => doneWith(id)
  setNow({ id, phase: 'playing' })
  synth.speak(u)
}

// ---------- Natürliche Stimme (Server) ----------
/** Gratis-Kontingent (oder Tageslimit) erschöpft: so lange die Stimme des Geräts nehmen, statt jedes Mal neu zu fragen */
const PAUSE_MS = 15 * 60_000
let pausedUntil = 0
const pauseListeners = new Set<() => void>()
export const naturalPaused = () => Date.now() < pausedUntil
function pauseNatural() {
  pausedUntil = Date.now() + PAUSE_MS
  pauseListeners.forEach(l => l())
  setTimeout(() => pauseListeners.forEach(l => l()), PAUSE_MS + 50)
}
export function useNaturalPaused(): boolean {
  return useSyncExternalStore(l => { pauseListeners.add(l); return () => { pauseListeners.delete(l) } }, naturalPaused)
}

let player: HTMLAudioElement | null = null
let pending: AbortController | null = null
/** Schon erzeugte Aufnahmen: erneutes Anhören kostet nichts */
const cache = new Map<string, string>()

/** Eine kurze stille WAV-Datei, um die Wiedergabe auf iOS im Tipp freizuschalten */
function silence(): string {
  const n = 2400, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 24000, true)
  d.setUint32(28, 48000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 2, true)
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
}
let silent = ''

let unlocked = false
/** Muss direkt in einem Klick laufen: iOS spielt sonst nach der Wartezeit nichts ab */
export function unlockSpeech() {
  if (unlocked || typeof window === 'undefined') return
  unlocked = true
  if (canSynth()) { const u = new SpeechSynthesisUtterance(''); u.volume = 0; window.speechSynthesis.speak(u) }
  try {
    player ??= new Audio()
    silent ||= silence()
    player.src = silent
    void player.play().catch(() => {})
  } catch { /* ohne Audio-Element bleibt das Vorlesen des Browsers */ }
}

/** Alles Vorlesen sofort beenden (neue Karte, Mikrofon, Panel zu) */
export function hush() {
  pending?.abort(); pending = null
  if (canSynth()) window.speechSynthesis.cancel()
  if (player) player.pause()
  setNow(null)
}

const clean = (text: string) => text.replace(/[*_`#>]/g, '').trim()

/** Liest vor: natürlich über den Server, wenn möglich; bei jedem Fehler mit der Stimme des Browsers. `id` kennzeichnet die Antwort für den Knopf */
export async function speak(raw: string, natural: boolean, id = raw) {
  const text = clean(raw)
  if (!text) return
  hush()
  if (!natural || naturalPaused()) return speakBrowser(text, id)
  const ctrl = new AbortController()
  pending = ctrl
  setNow({ id, phase: 'loading' })
  try {
    let url = cache.get(text)
    if (!url) {
      url = URL.createObjectURL(await api.aiSpeak(text, locale().startsWith('en') ? 'en' : 'de', ctrl.signal))
      cache.set(text, url)
    }
    if (ctrl.signal.aborted) return
    player ??= new Audio()
    player.src = url
    player.onended = () => doneWith(id)
    await player.play()
    if (!ctrl.signal.aborted) setNow({ id, phase: 'playing' })
  } catch (e) {
    if (e instanceof ApiError && e.status === 429) pauseNatural()
    if (!ctrl.signal.aborted) speakBrowser(text, id)
  } finally {
    if (pending === ctrl) pending = null
  }
}

export const canSpeak = () => canSynth() || typeof Audio !== 'undefined'
