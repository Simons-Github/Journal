import { afterEach, describe, expect, it, vi } from 'vitest'

const aggregate = vi.fn()
vi.mock('../db.js', () => ({ prisma: { aiUsage: { aggregate } } }))
const { speakable, synthesize, synthesizeCloud, cloudVoice, cloudCharsThisMonth, cloudFreeChars, estimateSpeechMicros, ttsModel } = await import('./speech.js')

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('Vorlesen mit Gemini', () => {
  it('schickt Text, Stimme und Stil und liest die WAV-Datei aus der Antwort', async () => {
    const wav = Buffer.from('RIFFxxxxWAVE')
    const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({
      steps: [{ type: 'model_output', content: [{ type: 'audio', mime_type: 'audio/wav', data: wav.toString('base64') }] }],
      usage: { total_input_tokens: 20, total_output_tokens: 250 },
    })))
    vi.stubGlobal('fetch', call)
    const r = await synthesize('Hallo, wie geht es dir?', 'key')
    expect(r.audio.equals(wav)).toBe(true)
    expect(r.usage).toMatchObject({ inputTokens: 20, outputTokens: 250 })
    expect(r.usage.costMicros).toBeGreaterThan(0)
    const [url, init] = call.mock.calls[0]
    expect(url).toMatch(/\/interactions$/)
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('key')
    const body = JSON.parse(String(init.body))
    expect(body).toMatchObject({ model: ttsModel(), response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'Sulafat' }] } })
    expect(body.input[0].content[0]).toMatchObject({ type: 'text', text: 'Hallo, wie geht es dir?' })
  })

  it('meldet einen abgelehnten Key verständlich', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad' } }), { status: 403 })))
    await expect(synthesize('Hallo', 'key')).rejects.toMatchObject({ status: 400 })
  })

  it('entfernt Markdown und schätzt die Kosten bekannt, nicht mit dem Opus-Preis', () => {
    expect(speakable('**Fett** und `Code`\n\n- Liste')).toBe('Fett und Code - Liste')
    // ca. 100 Sekunden Audio kosten bei Flash-Lite TTS deutlich unter einem Cent
    expect(estimateSpeechMicros('x'.repeat(1500))).toBeLessThan(20_000)
  })
})

describe('Vorlesen mit Google Cloud (Chirp 3 HD)', () => {
  it('schickt Text, deutsche Chirp-Stimme und MP3 und liefert die Audiodaten', async () => {
    const mp3 = Buffer.from('ID3xxxx')
    const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ audioContent: mp3.toString('base64') })))
    vi.stubGlobal('fetch', call)
    const audio = await synthesizeCloud('Hallo!', 'key', 'de')
    expect(audio.equals(mp3)).toBe(true)
    const [url, init] = call.mock.calls[0]
    expect(url).toMatch(/\/v1\/text:synthesize$/)
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('key')
    expect(JSON.parse(String(init.body))).toEqual({
      input: { text: 'Hallo!' },
      voice: { languageCode: 'de-DE', name: 'de-DE-Chirp3-HD-Sulafat' },
      audioConfig: { audioEncoding: 'MP3' },
    })
  })

  it('nimmt für Englisch die englische Stimme', () => {
    expect(cloudVoice('en')).toBe('en-US-Chirp3-HD-Sulafat')
  })

  it('meldet einen abgelehnten Key oder eine nicht aktivierte API verständlich', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'disabled' } }), { status: 403 })))
    await expect(synthesizeCloud('Hallo', 'key', 'de')).rejects.toMatchObject({ status: 400 })
  })

  it('zählt die Zeichen des Monats und bleibt unter dem Gratis-Kontingent', async () => {
    aggregate.mockResolvedValueOnce({ _sum: { inputTokens: 1234 } })
    expect(await cloudCharsThisMonth('u1')).toBe(1234)
    const where = aggregate.mock.calls[0][0].where
    expect(where).toMatchObject({ userId: 'u1', model: 'chirp3-hd' })
    expect(where.createdAt.gte.getDate()).toBe(1)
    expect(cloudFreeChars()).toBeLessThan(1_000_000)
  })
})
