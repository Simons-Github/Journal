import { describe, expect, it } from 'vitest'
import { appendDictation, cleanDictation } from './dictation'

describe('cleanDictation', () => {
  it('entfernt Fülllaute, aber keine Wörter', () => {
    expect(cleanDictation('Ähm, die Membran ist äh gefaltet, um mehr Platz zu haben', 'de')).toBe('die Membran ist gefaltet, um mehr Platz zu haben')
    expect(cleanDictation('uhm the umbrella um opens', 'en')).toBe('the umbrella opens')
  })

  it('setzt Befehle in Umbrüche und Stichpunkte um', () => {
    expect(cleanDictation('Zwei Gründe. Neue Zeile. mehr Fläche', 'de')).toBe('Zwei Gründe.\nmehr Fläche')
    expect(cleanDictation('erstens neuer Absatz zweitens', 'de')).toBe('erstens\n\nzweitens')
    expect(cleanDictation('Gründe, Stichpunkt Fläche neuer Stichpunkt Enzyme', 'de')).toBe('Gründe\n- Fläche\n- Enzyme')
    expect(cleanDictation('one new line two bullet point three', 'en')).toBe('one\ntwo\n- three')
  })

  it('lässt die Wörter im normalen Satz stehen', () => {
    expect(cleanDictation('Dann kommt eine neue Zeile in die Tabelle', 'de')).toBe('Dann kommt eine neue Zeile in die Tabelle')
    expect(cleanDictation('Die Stichpunkte reichen', 'de')).toBe('Die Stichpunkte reichen')
  })
})

describe('appendDictation', () => {
  it('beginnt groß und hängt mit Leerzeichen an', () => {
    const first = appendDictation('', 'die Fläche wird größer', 'de')
    expect(first).toBe('Die Fläche wird größer')
    expect(appendDictation(first, 'und mehr Enzyme passen', 'de')).toBe('Die Fläche wird größer und mehr Enzyme passen')
  })

  it('schreibt nach Befehl und Satzende groß', () => {
    expect(appendDictation('Erstens', 'neue Zeile zweitens', 'de')).toBe('Erstens\nZweitens')
    expect(appendDictation('Fertig.', 'danach mehr', 'de')).toBe('Fertig. Danach mehr')
    expect(appendDictation('Gründe:\n', 'fläche', 'de')).toBe('Gründe:\nFläche')
    expect(appendDictation('', 'Stichpunkt fläche', 'de')).toBe('- Fläche')
  })

  it('lässt Getipptes unverändert', () => {
    expect(appendDictation('pH. wert steigt. ok', 'weiter', 'de')).toBe('pH. wert steigt. ok weiter')
    expect(appendDictation('Antwort', 'ähm', 'de')).toBe('Antwort')
  })
})
