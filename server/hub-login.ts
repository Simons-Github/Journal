import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { Router, type Request, type Response } from 'express'
import { prisma } from './db.js'
import { secret, sessionUserId, setSession } from './auth.js'
import { handler, isSecure } from './http.js'

/**
 * „Login via Berger Labs“: das Journal als OIDC-Client des Hubs (Code-Flow mit PKCE).
 * Konten werden nur über die Hub-ID (`sub`) zugeordnet, nie automatisch über die E-Mail:
 * wer schon ein Journal-Konto hat, meldet sich mit Passwort an und verknüpft in den Einstellungen.
 *
 * Konfiguration: HUB_OIDC_ISSUER, HUB_OIDC_CLIENT_ID, HUB_OIDC_CLIENT_SECRET, HUB_OIDC_REDIRECT_URI
 */
const FLOW_COOKIE = 'hub_oidc'
const FLOW_TTL_S = 600

function config() {
  const issuer = process.env.HUB_OIDC_ISSUER?.replace(/\/+$/, '')
  const clientId = process.env.HUB_OIDC_CLIENT_ID
  const clientSecret = process.env.HUB_OIDC_CLIENT_SECRET
  const redirectUri = process.env.HUB_OIDC_REDIRECT_URI
  if (!issuer || !clientId || !clientSecret || !redirectUri) return null
  return { issuer, clientId, clientSecret, redirectUri }
}

interface Discovery { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string }
let discoveryCache: { issuer: string; at: number; doc: Discovery; jwks: ReturnType<typeof createRemoteJWKSet> } | undefined
async function discovery(issuer: string) {
  if (discoveryCache?.issuer === issuer && Date.now() - discoveryCache.at < 3600_000) return discoveryCache
  const res = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5_000) })
  if (!res.ok) throw new Error('Der Hub ist nicht erreichbar')
  const doc = await res.json() as Discovery
  if (doc.issuer !== issuer) throw new Error('Der Hub meldet einen anderen Issuer')
  discoveryCache = { issuer, at: Date.now(), doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)) }
  return discoveryCache
}

const b64 = (bytes = 32) => randomBytes(bytes).toString('base64url')
const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

interface Flow { state: string; nonce: string; verifier: string; link: string | null }

function back(res: Response, params: Record<string, string>) {
  res.redirect(`/einstellungen?${new URLSearchParams(params)}#konto`)
}

export const hubLoginRouter = Router()

/** Ob der Button angezeigt wird und ob das angemeldete Konto schon verknüpft ist */
hubLoginRouter.get('/status', handler(async (req, res) => {
  const userId = sessionUserId(req)
  const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { hubSub: true } }) : null
  res.json({ enabled: !!config(), linked: !!user?.hubSub })
}))

/** Start: ?link=1 verknüpft das angemeldete Konto, sonst Anmeldung bzw. neues Konto */
hubLoginRouter.get('/start', handler(async (req, res) => {
  const c = config()
  if (!c) return back(res, { hub_login_error: 'Login via Berger Labs ist nicht eingerichtet.' })
  let doc: Discovery
  try { doc = (await discovery(c.issuer)).doc } catch { return back(res, { hub_login_error: 'Der Hub ist gerade nicht erreichbar.' }) }
  const link = req.query.link === '1' ? sessionUserId(req) : null
  if (req.query.link === '1' && !link) return back(res, { hub_login_error: 'Zum Verknüpfen bitte zuerst anmelden.' })
  const flow: Flow = { state: b64(), nonce: b64(), verifier: b64(48), link }
  // Kurzlebig, signiert, nur für den Rückweg; Lax, weil der Hub per Top-Level-Weiterleitung zurückkommt
  res.cookie(FLOW_COOKIE, jwt.sign(flow, secret(), { expiresIn: FLOW_TTL_S }), {
    httpOnly: true, secure: isSecure(req), sameSite: 'lax', path: '/api/auth/hub', maxAge: FLOW_TTL_S * 1000,
  })
  const url = new URL(doc.authorization_endpoint)
  url.search = new URLSearchParams({
    response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: 'openid email',
    state: flow.state, nonce: flow.nonce, code_challenge: challenge(flow.verifier), code_challenge_method: 'S256',
  }).toString()
  res.redirect(url.toString())
}))

hubLoginRouter.get('/callback', handler(async (req: Request, res: Response) => {
  const c = config()
  const raw = req.cookies?.[FLOW_COOKIE]
  res.clearCookie(FLOW_COOKIE, { httpOnly: true, secure: isSecure(req), sameSite: 'lax', path: '/api/auth/hub' })
  if (!c || !raw) return back(res, { hub_login_error: 'Die Anmeldung ist abgelaufen. Bitte noch einmal versuchen.' })
  let flow: Flow
  try { flow = jwt.verify(raw, secret()) as unknown as Flow } catch { return back(res, { hub_login_error: 'Die Anmeldung ist abgelaufen. Bitte noch einmal versuchen.' }) }
  if (typeof req.query.state !== 'string' || req.query.state !== flow.state) return back(res, { hub_login_error: 'Ungültige Antwort vom Hub.' })
  if (typeof req.query.error === 'string' || typeof req.query.code !== 'string') return back(res, { hub_login_error: 'Der Hub hat die Anmeldung abgelehnt.' })

  let sub: string, email: string
  try {
    const { doc, jwks } = await discovery(c.issuer)
    const tokenRes = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: req.query.code, redirect_uri: c.redirectUri,
        code_verifier: flow.verifier, client_id: c.clientId, client_secret: c.clientSecret,
      }),
      signal: AbortSignal.timeout(8_000),
    })
    const tokens = await tokenRes.json() as { id_token?: string }
    if (!tokenRes.ok || !tokens.id_token) throw new Error('kein Token')
    const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: c.issuer, audience: c.clientId, algorithms: ['RS256'] })
    if (payload.nonce !== flow.nonce || typeof payload.sub !== 'string' || typeof payload.email !== 'string') throw new Error('nonce')
    sub = payload.sub
    email = payload.email.trim().toLowerCase()
  } catch {
    return back(res, { hub_login_error: 'Die Anmeldung beim Hub konnte nicht bestätigt werden.' })
  }

  const owner = await prisma.user.findUnique({ where: { hubSub: sub } })

  // Verknüpfen: nur das gerade angemeldete Konto, und nur wenn die Hub-ID noch frei ist
  if (flow.link) {
    if (owner && owner.id !== flow.link) return back(res, { hub_login_error: 'Dieses Berger-Labs-Konto ist schon mit einem anderen Journal-Konto verknüpft.' })
    await prisma.user.update({ where: { id: flow.link }, data: { hubSub: sub } })
    return back(res, { hub_linked: '1' })
  }

  if (owner) {
    setSession(req, res, owner.id)
    return res.redirect('/')
  }
  // Neues Konto, außer die E-Mail gehört schon jemandem: dann niemals automatisch zusammenführen
  if (await prisma.user.findUnique({ where: { email } })) {
    return back(res, { hub_login_error: 'Für diese E-Mail gibt es schon ein Journal-Konto. Melde dich mit deinem Passwort an und verknüpfe Berger Labs danach hier in den Einstellungen.' })
  }
  // Passwort ist unbekannt (zufällig); Anmeldung nur über den Hub, bis ein Passwort gesetzt wird
  const user = await prisma.user.create({ data: { email, hubSub: sub, passwordHash: await bcrypt.hash(b64(), 12) } })
  setSession(req, res, user.id)
  res.redirect('/')
}))
