import { useState, useSyncExternalStore } from 'react'
import { DEFAULT_SCHEDULER, Grade, SCHEDULER_LIMITS, SchedulerSettings, getScheduler, parseSteps, previewPath, setScheduler, subscribeScheduler } from '../srs'
import { Section } from './ui'
import { t } from '../i18n'

type NumKey = keyof typeof SCHEDULER_LIMITS
type StepKey = 'learningSteps' | 'relearningSteps'

const GRADE_LABEL: Record<Grade, string> = { again: 'Nochmal', hard: 'Schwer', good: 'Gut', easy: 'Leicht' }
const PATHS: { title: string; grades: Grade[] }[] = [
  { title: 'Immer „Gut“', grades: Array(8).fill('good') },
  { title: 'Erst „Leicht“, dann „Gut“', grades: ['easy', ...Array(6).fill('good')] },
  { title: 'Gut, Gut, Vergessen, dann „Gut“', grades: ['good', 'good', 'again', 'good', 'good', 'good', 'good'] },
]

const GROUPS: { title: string; steps?: { key: StepKey; label: string; hint: string }; nums: { key: NumKey; label: string; hint: string; unit: string }[] }[] = [
  {
    title: 'Lernphase',
    steps: { key: 'learningSteps', label: 'Schritte der Lernphase', hint: 'Neue Karten durchlaufen diese Schritte, bevor die Intervalle wachsen. Trenne sie mit Kommas, erlaubt sind m, h und d, z. B. „10m, 1d, 3d“.' },
    nums: [{ key: 'easyInterval', label: 'Intervall bei „Leicht“', hint: 'Mit „Leicht“ in der Lern- oder Wiederlernphase springt die Karte sofort in die Wachstumsphase und kommt nach so vielen Tagen wieder.', unit: 'Tage' }],
  },
  {
    title: 'Wachstumsphase',
    nums: [
      { key: 'startEase', label: 'Start-Ease', hint: 'Wie schnell das Intervall bei „Gut“ wächst: 230 % heißt, es wird mit 2,3 multipliziert. Der Wert jeder Karte passt sich an deine Antworten an.', unit: '%' },
      { key: 'easyBonus', label: 'Leicht-Bonus', hint: 'Zusätzlicher Faktor, wenn du „Leicht“ drückst.', unit: '%' },
      { key: 'intervalMultiplier', label: 'Intervall-Multiplikator', hint: 'Streckt oder staucht alle Intervalle: 150 % macht sie anderthalbmal so lang, 80 % kürzer.', unit: '%' },
      { key: 'overdueHard', label: 'Verspätungsbonus „Schwer“', hint: 'Anteil der Tage, die du zu spät dran warst, der zum Intervall zählt. 0 % ignoriert die Verspätung.', unit: '%' },
      { key: 'overdueGood', label: 'Verspätungsbonus „Gut“', hint: 'Wie oben, wenn du „Gut“ drückst.', unit: '%' },
      { key: 'overdueEasy', label: 'Verspätungsbonus „Leicht“', hint: 'Wie oben, wenn du „Leicht“ drückst.', unit: '%' },
      { key: 'maxInterval', label: 'Maximales Intervall', hint: 'Längere Intervalle werden auf diesen Wert gekürzt. 365 heißt: jede Karte kommt mindestens einmal im Jahr.', unit: 'Tage' },
    ],
  },
  {
    title: 'Wiederlernphase',
    steps: { key: 'relearningSteps', label: 'Schritte nach dem Vergessen', hint: 'Folgen auf die Minuten oben. Leer lassen, wenn die Karte danach gleich wieder normal geplant werden soll.' },
    nums: [
      { key: 'forgetMinutes', label: 'Wartezeit bei „Nochmal“', hint: 'So viele Minuten, bevor eine vergessene Karte wieder erscheint.', unit: 'Min.' },
      { key: 'lapseMultiplier', label: 'Intervall nach Vergessen', hint: 'Mit diesem Anteil des alten Intervalls kommt die Karte zurück: 10 % macht aus 30 Tagen 3 Tage.', unit: '%' },
    ],
  },
]

/** Zahlenfeld, das nur gültige Werte übernimmt und beim Verlassen auf den gespeicherten Wert zurückspringt */
function NumField({ k, label }: { k: NumKey; label: string }) {
  const s = useScheduler()
  const [raw, setRaw] = useState<string | null>(null)
  const [lo, hi] = SCHEDULER_LIMITS[k]
  const shown = raw ?? String(s[k])
  const n = Number(shown)
  const valid = shown.trim() !== '' && Number.isInteger(n) && n >= lo && n <= hi
  return (
    <input type="number" inputMode="numeric" min={lo} max={hi} value={shown} aria-label={t(label)} aria-invalid={!valid}
      onChange={e => { setRaw(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isInteger(v) && v >= lo && v <= hi) setScheduler({ ...s, [k]: v }) }}
      onBlur={() => setRaw(null)} />
  )
}

function StepsField({ k, label }: { k: StepKey; label: string }) {
  const s = useScheduler()
  const [raw, setRaw] = useState<string | null>(null)
  const shown = raw ?? s[k]
  const valid = parseSteps(shown) !== null
  return (
    <input type="text" value={shown} aria-label={t(label)} aria-invalid={!valid} placeholder="1d, 2d" spellCheck={false}
      onChange={e => { setRaw(e.target.value); if (parseSteps(e.target.value) !== null && !(k === 'learningSteps' && !parseSteps(e.target.value)!.length)) setScheduler({ ...s, [k]: e.target.value }) }}
      onBlur={() => setRaw(null)} />
  )
}

const useScheduler = (): SchedulerSettings => useSyncExternalStore(subscribeScheduler, getScheduler)

/** Einstellungen des Wiederholungsplaners für Karteikarten (Anki-SM-2 wie in RemNote) mit Vorschau */
export function SchedulerSettingsPanel() {
  const s = useScheduler()
  const changed = (Object.keys(DEFAULT_SCHEDULER) as (keyof SchedulerSettings)[]).some(k => s[k] !== DEFAULT_SCHEDULER[k])
  return (
    <>
      <Section>
        <p className="hint">{t('Der Planer folgt dem Standard-Scheduler von RemNote (Anki SM-2): Neue Karten durchlaufen feste Lernschritte, danach wachsen die Intervalle. Die Standardwerte sind die von RemNote. Änderungen gelten sofort und nur für dieses Gerät, bereits geplante Karten behalten ihr Datum.')}</p>
        <div className="sched-preview" role="group" aria-label={t('Vorschau')}>
          {PATHS.map(p => (
            <div key={p.title} className="sched-path">
              <div className="sched-path-title">{t(p.title)}</div>
              <ol>
                {previewPath(p.grades).map((x, i) => (
                  <li key={i} className={`g-${x.grade}`}><span>{t(GRADE_LABEL[x.grade])}</span><b>{x.label}</b></li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </Section>
      {GROUPS.map(g => (
        <Section key={g.title} title={g.title}>
          {g.steps && (
            <div className="sched-field">
              <label><span>{t(g.steps.label)}</span><StepsField k={g.steps.key} label={g.steps.label} /></label>
              <p className="muted small">{t(g.steps.hint)}</p>
            </div>
          )}
          {g.nums.map(n => (
            <div key={n.key} className="sched-field">
              <label><span>{t(n.label)}</span><span className="sched-num"><NumField k={n.key} label={n.label} /><em>{t(n.unit)}</em></span></label>
              <p className="muted small">{t(n.hint)}</p>
            </div>
          ))}
        </Section>
      ))}
      <Section>
        <div className="toolbar">
          <button className="btn" disabled={!changed} onClick={() => setScheduler(DEFAULT_SCHEDULER)}>{t('Auf RemNote-Standard zurücksetzen')}</button>
        </div>
      </Section>
    </>
  )
}
