import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api'
import { bestVoice, hush, naturalPaused, speak, speakingNow } from './speech'

const v = (name: string, lang: string, localService = true) => ({ name, lang, localService })

describe('Stimmauswahl', () => {
  it('bevorzugt natürliche Stimmen vor kompakten', () => {
    const list = [v('Anna', 'de-DE'), v('Anna (Kompakt)', 'de-DE'), v('Anna (Premium)', 'de-DE'), v('Samantha (Premium)', 'en-US')]
    expect(bestVoice(list, 'de-DE')?.name).toBe('Anna (Premium)')
    expect(bestVoice([v('Microsoft Katja Online (Natural) - German (Germany)', 'de-DE', false), v('Microsoft Hedda - German', 'de-DE')], 'de-DE')?.name).toMatch(/Katja/)
    expect(bestVoice([v('Google Deutsch', 'de-DE', false), v('Eddy (Deutsch (Deutschland))', 'de-DE')], 'de-DE')?.name).toBe('Google Deutsch')
  })

  it('nimmt nur Stimmen der Sprache und meidet Spaßstimmen', () => {
    expect(bestVoice([v('Eddy (Deutsch (Deutschland))', 'de-DE'), v('Anna', 'de-DE')], 'de-DE')?.name).toBe('Anna')
    expect(bestVoice([v('Samantha', 'en-US')], 'de-DE')).toBeNull()
    expect(bestVoice([v('Zarvox', 'en-US'), v('Daniel', 'en_GB')], 'en-GB')?.name).toBe('Daniel')
  })
})

describe('Anhören-Knopf', () => {
  it('zeigt „lädt“ für genau die Antwort, die vorgelesen wird, und Stopp setzt zurück', async () => {
    let finish: (b: Blob) => void = () => {}
    const call = vi.spyOn(api, 'aiSpeak').mockImplementation(() => new Promise<Blob>(r => { finish = r }))
    const done = speak('Eine Antwort', true, 'a1')
    expect(speakingNow()).toEqual({ id: 'a1', phase: 'loading' })
    hush()
    expect(speakingNow()).toBeNull()
    finish(new Blob(['x']))
    await done
    expect(speakingNow()).toBeNull()
    call.mockRestore()
  })

  it('ohne Stimme im Gerät bleibt der Knopf nicht hängen', async () => {
    await speak('Hallo', false, 'a2')
    expect(speakingNow()).toBeNull()
  })
})

describe('Gratis-Kontingent von Gemini', () => {
  it('fragt nach einem 429 eine Weile nicht mehr nach und liest mit der Gerätestimme', async () => {
    const call = vi.spyOn(api, 'aiSpeak').mockRejectedValue(new ApiError('Kontingent', 429))
    await speak('Hallo', true)
    expect(call).toHaveBeenCalledTimes(1)
    expect(naturalPaused()).toBe(true)
    await speak('Noch einmal', true)
    expect(call).toHaveBeenCalledTimes(1)
    call.mockRestore()
  })
})
