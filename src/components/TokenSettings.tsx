import { FormEvent, useEffect, useState } from 'react'
import { Check as CheckIcon, Copy, KeyRound } from 'lucide-react'
import { API_URL, ApiError, TokenInfo, api } from '../api'
import { Section } from './ui'
import { locale, t } from '../i18n'

/** Adresse des MCP-Endpunkts, auch wenn die API unter einer relativen Adresse (/api) läuft */
const mcpUrl = () => new URL(API_URL, window.location.origin).href.replace(/\/+$/, '') + '/mcp'
const command = (token: string) => `claude mcp add --transport http journal ${mcpUrl()} --header "Authorization: Bearer ${token}"`

/** Text zum Einfügen in einen Agenten (Claude Code o. Ä.), der die Verbindung selbst einrichtet */
const agentPrompt = (token: string) => t(
  'Richte den Journal-MCP-Server für mich ein. Er läuft remote per HTTP (Streamable HTTP) unter {url} und authentifiziert sich mit dem Header „Authorization: Bearer {token}“.\n\nIn Claude Code führst du dafür diesen Befehl aus:\n{command}\n\nNutzt du ein anderes Programm, trag den Server dort als Remote-MCP-Server mit genau diesem Header ein.\n\nPrüfe danach, ob die Verbindung steht (zum Beispiel mit dem Tool list_areas), und sag mir, ob ich neu starten muss. Gib das Token nicht in deiner Antwort aus.',
  { url: mcpUrl(), token, command: command(token) },
)

/** Persönliche Zugriffs-Tokens, z. B. damit Claude Code über den MCP-Server Tasks anlegen kann */
export function TokenSettings() {
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null)
  const [name, setName] = useState('Claude Code')
  const [fresh, setFresh] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [way, setWay] = useState<'agent' | 'terminal'>('agent')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const fail = (e: unknown) => setError(e instanceof ApiError ? t(e.message) : t('Unbekannter Fehler'))
  useEffect(() => { api.tokens().then(setTokens).catch(fail) }, [])

  async function create(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true); setError(''); setCopied(false); setWay('agent')
    try {
      const { token, ...info } = await api.createToken(name.trim())
      setFresh(token)
      setTokens(list => [info, ...(list ?? [])])
    } catch (err) { fail(err) } finally { setBusy(false) }
  }
  async function revoke(tok: TokenInfo) {
    if (!confirm(t('Token „{name}“ widerrufen? Programme, die es nutzen, verlieren sofort den Zugriff.', { name: tok.name }))) return
    setError('')
    try { await api.revokeToken(tok.id); setTokens(list => (list ?? []).filter(x => x.id !== tok.id)) } catch (err) { fail(err) }
  }
  async function copy() {
    if (!fresh) return
    try { await navigator.clipboard.writeText(way === 'agent' ? agentPrompt(fresh) : command(fresh)); setCopied(true) } catch { /* Zwischenablage nicht verfügbar */ }
  }

  return (
    <Section title="Zugriffs-Tokens" icon="🔑">
      <p className="ai-set-lead">
        {t('Mit einem Token kann ein Programm wie Claude Code über den MCP-Server Tasks, Projekte und Ziele in deinem Workspace ändern. Jede Änderung legt vorher eine Sicherung an. Ein Token kann weder die KI-Keys noch dein Konto verwalten.')}
      </p>
      {error && <div className="ai-error" role="alert">{error}</div>}
      <form className="ai-key-form" onSubmit={create}>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={60} aria-label={t('Name des Tokens')} placeholder={t('Name, z. B. Claude Code')} />
        <button className="btn primary" disabled={!name.trim() || busy}>{t('Token erstellen')}</button>
      </form>
      {fresh && (
        <div className="ai-key" role="status">
          <div className="ai-key-head"><KeyRound size={16} strokeWidth={1.9} /><span className="strong">{t('Neues Token – wird nur jetzt angezeigt')}</span></div>
          <div className="toolbar" role="tablist" aria-label={t('Verbindung einrichten')}>
            {(['agent', 'terminal'] as const).map(w => (
              <button key={w} role="tab" aria-selected={way === w} className={`chip${way === w ? ' on' : ''}`} onClick={() => { setWay(w); setCopied(false) }}>
                {w === 'agent' ? t('Agent erledigt das') : t('Im Terminal')}
              </button>
            ))}
          </div>
          <p className="muted small">
            {way === 'agent'
              ? t('Kopiere diesen Text und füge ihn in Claude Code oder einen anderen Agenten ein. Er richtet die Verbindung selbst ein.')
              : t('Füge diesen Befehl in dein Terminal ein, um Claude Code zu verbinden:')}
          </p>
          <code className="token-value token-pre">{way === 'agent' ? agentPrompt(fresh) : command(fresh)}</code>
          <div className="ai-key-actions">
            <button className="chip" onClick={copy}>{copied ? <CheckIcon size={14} /> : <Copy size={14} />} {copied ? t('Kopiert') : way === 'agent' ? t('Text kopieren') : t('Befehl kopieren')}</button>
            <button className="chip" onClick={() => setFresh(null)}>{t('Fertig')}</button>
          </div>
          <p className="muted small">{t('Nur das Token, für andere Programme:')} <code className="token-inline">{fresh}</code></p>
        </div>
      )}
      {tokens && tokens.length > 0 && (
        <div className="ai-keys">
          {tokens.map(tok => (
            <div className="ai-key" key={tok.id}>
              <div className="ai-key-head">
                <KeyRound size={16} strokeWidth={1.9} />
                <span className="strong">{tok.name}</span>
                <span className="pill tone-gray">…{tok.last4}</span>
              </div>
              <div className="ai-key-actions">
                <span className="muted small">
                  {t('Erstellt {date}', { date: new Date(tok.createdAt).toLocaleDateString(locale()) })} · {tok.lastUsedAt ? t('zuletzt genutzt {date}', { date: new Date(tok.lastUsedAt).toLocaleDateString(locale()) }) : t('noch nie genutzt')}
                </span>
                <button className="chip" onClick={() => revoke(tok)}>{t('Widerrufen')}</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}
