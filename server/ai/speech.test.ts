import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ prisma: {} }))
const { speakable, synthesize, estimateSpeechMicros, ttsModel } = await import('./speech.js')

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
