import { useEffect, useState } from 'react'
import { API_URL, api } from '../api'
import { t } from '../i18n'

/**
 * „Login via Berger Labs“ (Anmeldung über den Hub). Erscheint nur, wenn der Server dafür
 * eingerichtet ist. Ohne Konto: anmelden oder neues Konto. Mit Konto: verknüpfen.
 */
type Message = { ok: boolean; text: string } | null

/**
 * Rückmeldung des Servers nach dem Rücksprung (?hub_login_error / ?hub_linked), einmal pro Seitenaufruf gelesen.
 * Nicht im Komponenten-Zustand: die Komponente wird mehrfach eingehängt (StrictMode, Wechsel nach dem
 * Login-Check), und das erste Einhängen räumt die URL schon auf.
 */
let pendingMessage: Message | undefined
function takeMessage(): Message {
  if (pendingMessage === undefined) {
    const q = new URLSearchParams(window.location.search)
    const error = q.get('hub_login_error')
    const linked = q.get('hub_linked')
    if (error || linked) window.history.replaceState(null, '', window.location.pathname + window.location.hash)
    pendingMessage = error ? { ok: false, text: error } : linked ? { ok: true, text: 'Mit Berger Labs verknüpft.' } : null
  }
  return pendingMessage
}

export function HubLogin({ loggedIn }: { loggedIn: boolean }) {
  const [status, setStatus] = useState<{ enabled: boolean; linked: boolean } | null>(null)
  const [message] = useState(takeMessage)
  useEffect(() => { api.hubLoginStatus().then(setStatus, () => setStatus(null)) }, [loggedIn])

  if (!status?.enabled && !message) return null
  return (
    <div className="hub-login">
      {message && <p className={message.ok ? 'notice' : 'error'} role={message.ok ? undefined : 'alert'}>{t(message.text)}</p>}
      {status?.enabled && !loggedIn && (
        <a className="btn" href={`${API_URL}/auth/hub/start`}>{t('Login via Berger Labs')}</a>
      )}
      {status?.enabled && loggedIn && (status.linked
        ? <p className="hint small">{t('Dein Konto ist mit Berger Labs verknüpft. Du kannst dich auch darüber anmelden.')}</p>
        : <a className="btn" href={`${API_URL}/auth/hub/start?link=1`}>{t('Mit Berger Labs verknüpfen')}</a>)}
    </div>
  )
}
