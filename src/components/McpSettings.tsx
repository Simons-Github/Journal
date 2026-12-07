import { useEffect, useState } from 'react'
import { Check as CheckIcon, CheckSquare, Copy, FolderKanban, Key, Lock, Plug, Target } from 'lucide-react'
import { API_URL, ApiError, TokenInfo, api } from '../api'
import { locale, t } from '../i18n'

type Way = 'agent' | 'code' | 'manual'
const WAYS: { id: Way; label: string }[] = [
  { id: 'agent', label: 'Agent erledigt das' },
  { id: 'code', label: 'Claude Code' },
  { id: 'manual', label: 'Manuell' },
]
const MASK = 'wm_••••••••'

/** Adresse des MCP-Endpunkts, auch wenn die API unter einer relativen Adresse (/api) läuft */
const mcpUrl = () => new URL(API_URL, window.location.origin).href.replace(/\/+$/, '') + '/mcp'
const header = (token: string) => `Authorization: Bearer ${token}`
const command = (token: string) => `claude mcp add --transport http journal ${mcpUrl()} --header "${header(token)}"`
/** Text zum Einfügen in einen Agenten, der die Verbindung selbst einrichtet */
const agentPrompt = (token: string) => t(
  'Richte den Journal-MCP-Server für mich ein. Er läuft remote per HTTP (Streamable HTTP) unter {url} und authentifiziert sich mit dem Header „Authorization: Bearer {token}“.\n\nIn Claude Code führst du dafür diesen Befehl aus:\n{command}\n\nNutzt du ein anderes Programm, trag den Server dort als Remote-MCP-Server mit genau diesem Header ein.\n\nPrüfe danach, ob die Verbindung steht (zum Beispiel mit dem Tool list_areas), und sag mir, ob ich neu starten muss. Gib das Token nicht in deiner Antwort aus.',
  { url: mcpUrl(), token, command: command(token) },
)

const STEPS: Record<Way, { one: string; oneHint: string; two: string; twoHint: string }> = {
  agent: { one: 'Text kopieren', oneHint: 'Er enthält die Adresse und dein Token.', two: 'In deinen Agenten einfügen', twoHint: 'Zum Beispiel Claude Code, Cursor oder Codex. Er richtet alles selbst ein.' },
  code: { one: 'Befehl kopieren', oneHint: 'Er enthält die Adresse und dein Token.', two: 'Im Terminal ausführen', twoHint: 'Danach Claude Code neu starten.' },
  manual: { one: 'Server eintragen', oneHint: 'Wähle in deinem Tool „Remote-Server“ mit Streamable HTTP.', two: 'Speichern und neu starten', twoHint: 'Je nach Tool findest du das unter „MCP“ oder „Connectors“.' },
}
const DEFAULT_NAME: Record<Way, string> = { agent: 'Agent', code: 'Claude Code', manual: 'Manuell' }

/** Kopieren-Knopf: wechselt kurz zu „Kopiert“ */
function CopyButton({ text, label = 'Kopieren' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => { if (done) { const id = setTimeout(() => setDone(false), 1600); return () => clearTimeout(id) } }, [done])
  return (
    <button className="chip" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true) } catch { /* Zwischenablage nicht verfügbar */ } }}>
      {done ? <CheckIcon size={13} /> : <Copy size={13} />}{done ? t('Kopiert') : t(label)}
    </button>
  )
}

/** Verbindung für Agenten und Tools (MCP): Token erstellen, Text oder Befehl kopieren, Tokens verwalten */
export function McpSettings() {
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null)
  const [way, setWay] = useState<Way>('agent')
  const [fresh, setFresh] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')

  const fail = (e: unknown) => setError(e instanceof ApiError ? t(e.message) : t('Unbekannter Fehler'))
  useEffect(() => { api.tokens().then(setTokens).catch(fail) }, [])

  async function create() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const { token, ...info } = await api.createToken(DEFAULT_NAME[way])
      setFresh(token)
      setTokens(list => [info, ...(list ?? [])])
    } catch (err) { fail(err) } finally { setBusy(false) }
  }
  async function revoke(tok: TokenInfo) {
    if (!confirm(t('Token „{name}“ widerrufen? Programme, die es nutzen, verlieren sofort den Zugriff.', { name: tok.name }))) return
    setError('')
    try { await api.revokeToken(tok.id); setTokens(list => (list ?? []).filter(x => x.id !== tok.id)) } catch (err) { fail(err) }
  }

  const token = fresh ?? MASK
  const lastUsed = (tokens ?? []).map(x => x.lastUsedAt).filter((d): d is string => !!d).sort().at(-1)
  const date = (s: string) => new Date(s).toLocaleDateString(locale())
  const s = STEPS[way]
  const body = way === 'agent' ? agentPrompt(token) : way === 'code' ? command(token) : ''
  const label = way === 'agent' ? 'Prompt für deinen Agenten' : 'Terminal'

  const reveal = (
    <button className="btn primary mcp-create" onClick={create} disabled={busy}>{busy ? t('Erstelle …') : t('Token erstellen')}</button>
  )

  return (
    <div className="mcp">
      <section className="card mcp-card">
        <div className="mcp-top">
          <div className="mcp-icon"><Plug size={19} strokeWidth={1.8} /></div>
          <div className="mcp-top-text">
            <div className="mcp-title">{t('Verbindung einrichten')}</div>
            <div className="muted small">{t('Dauert etwa eine Minute')}</div>
          </div>
          <span className={`pill ${lastUsed ? 'tone-green' : ''}`}>
            {lastUsed ? t('Aktiv · zuletzt genutzt {date}', { date: date(lastUsed) }) : t('Noch nicht genutzt')}
          </span>
        </div>

        {error && <div className="ai-error" role="alert">{error}</div>}

        <div className="mcp-tabs" role="tablist" aria-label={t('Verbindung einrichten')}>
          {WAYS.map(w => (
            <button key={w.id} role="tab" aria-selected={way === w.id} className={way === w.id ? 'on' : ''} onClick={() => setWay(w.id)}>{t(w.label)}</button>
          ))}
        </div>

        <ol className="mcp-steps">
          <li>
            <span className="mcp-dot">1</span>
            <div>
              <div className="mcp-step-title">{t(s.one)}</div>
              <div className="muted small">{t(s.oneHint)}</div>
              {way !== 'manual' ? (
                <div className="mcp-code">
                  <div className="mcp-code-head"><span>{t(label)}</span>{fresh ? <CopyButton text={body} /> : reveal}</div>
                  <pre className={expanded ? '' : 'clamp'}>{body}</pre>
                  <button className="mcp-more" onClick={() => setExpanded(x => !x)}>{expanded ? t('Weniger anzeigen') : t('Alles anzeigen')}</button>
                </div>
              ) : (
                <>
                  <div className="mcp-field"><span>URL</span><code>{mcpUrl()}</code><CopyButton text={mcpUrl()} /></div>
                  <div className="mcp-field"><span>Header</span><code>{header(token)}</code>{fresh ? <CopyButton text={header(fresh)} /> : reveal}</div>
                </>
              )}
              {fresh
                ? <div className="mcp-note"><Lock size={13} />{t('Das Token wird nur jetzt angezeigt.')} <button className="link-btn" onClick={() => setFresh(null)}>{t('Ausblenden')}</button></div>
                : <div className="mcp-note"><Lock size={13} />{t('Das Token erscheint nach dem Erstellen einmalig hier.')}</div>}
            </div>
          </li>
          <li>
            <span className="mcp-dot">2</span>
            <div>
              <div className="mcp-step-title">{t(s.two)}</div>
              <div className="muted small">{t(s.twoHint)}</div>
            </div>
          </li>
          <li>
            <span className="mcp-dot"><CheckIcon size={13} /></span>
            <div>
              <div className="mcp-step-title">{t('Fertig')}</div>
              <div className="muted small">{t('Frag zum Beispiel: „Welche Tasks sind heute fällig?“')}</div>
            </div>
          </li>
        </ol>

        <div className="mcp-caps">
          <span><CheckSquare size={13} />Tasks</span>
          <span><FolderKanban size={13} />{t('Projekte')}</span>
          <span><Target size={13} />{t('Ziele')}</span>
          <span className="off"><Lock size={13} />{t('Kein Zugriff auf Journal und Habits')}</span>
        </div>
      </section>

      <div className="mcp-list-head">
        <h3>{t('Aktive Tokens')}</h3>
      </div>
      {tokens && !tokens.length && <p className="muted small">{t('Noch keine Tokens.')}</p>}
      <div className="mcp-tokens">
        {(tokens ?? []).map(tok => (
          <div className="mcp-token" key={tok.id}>
            <Key size={17} strokeWidth={1.8} />
            <div className="mcp-token-text">
              <div><span className="strong">{tok.name}</span> <code>…{tok.last4}</code></div>
              <div className="muted small">
                {t('Erstellt {date}', { date: date(tok.createdAt) })} · {tok.lastUsedAt ? t('zuletzt genutzt {date}', { date: date(tok.lastUsedAt) }) : t('noch nie genutzt')}
              </div>
            </div>
            <button className="chip" onClick={() => revoke(tok)}>{t('Widerrufen')}</button>
          </div>
        ))}
      </div>
      <p className="hint small mcp-foot">{t('Ein Token kann Tasks, Projekte, Ziele, Fächer und Karteikarten ändern. Jede Änderung legt vorher eine Sicherung an. KI-Keys und dein Konto bleiben tabu.')}</p>
    </div>
  )
}
