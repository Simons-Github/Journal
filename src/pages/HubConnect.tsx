import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '../api'
import { useSync } from '../sync'
import { PageHeader, Section } from '../components/ui'
import { t } from '../i18n'

/** Zustimmung zur Verknüpfung mit dem Berger Labs Hub (der Hub leitet mit ?state=… hierher) */
export default function HubConnect() {
  const sync = useSync()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const state = params.get('state') ?? ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const connect = async () => {
    setBusy(true); setError('')
    try {
      const { redirect } = await api.hubLinkCode(state)
      window.location.assign(redirect)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader icon="🔗" title="Mit Berger Labs Hub verbinden" />
      <Section>
        {!state ? (
          <p className="hint">{t('Dieser Link ist unvollständig. Starte die Verbindung bitte noch einmal im Hub.')}</p>
        ) : !sync.auth ? (
          <>
            <p className="hint">{t('Für die Verbindung brauchst du ein Konto, damit der Hub dein synchronisiertes Journal erreicht.')}</p>
            <Link className="btn primary" to="/einstellungen#konto" onClick={() => rememberHubState(state)}>{t('Anmelden')}</Link>
          </>
        ) : (
          <>
            <p className="hint">{t('Der Hub möchte sich mit deinem Journal ({email}) verbinden. Danach darf er:', { email: sync.auth.email })}</p>
            <ul className="hint">
              <li>{t('Habits abhaken')}</li>
              <li>{t('Tasks anlegen')}</li>
            </ul>
            <p className="hint">{t('Welche Ereignisse das auslöst, legst du im Hub fest. Du kannst die Verbindung dort jederzeit trennen.')}</p>
            {error && <p className="hint" role="alert">{error}</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn primary" disabled={busy} onClick={connect}>{t('Verbinden')}</button>
              <button className="btn" onClick={() => navigate('/')}>{t('Abbrechen')}</button>
            </div>
          </>
        )}
      </Section>
    </>
  )
}

const PENDING_KEY = 'hub-pending-state'
const STATE_PATTERN = /^[A-Za-z0-9_-]{16,200}$/

function rememberHubState(state: string) {
  try { if (STATE_PATTERN.test(state)) sessionStorage.setItem(PENDING_KEY, state) } catch { /* privater Modus */ }
}

/** Nach dem Login-Umweg zurück zur Hub-Verknüpfung (in der Shell eingebunden) */
export function HubResume() {
  const sync = useSync()
  const navigate = useNavigate()
  const loggedIn = !!sync.auth
  useEffect(() => {
    if (!loggedIn) return
    let state: string | null = null
    try { state = sessionStorage.getItem(PENDING_KEY); sessionStorage.removeItem(PENDING_KEY) } catch { /* ignorieren */ }
    if (state && STATE_PATTERN.test(state)) navigate(`/hub-verbinden?state=${encodeURIComponent(state)}`)
  }, [loggedIn, navigate])
  return null
}
