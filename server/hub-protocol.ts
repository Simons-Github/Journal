/**
 * Berger Labs Hub – Protokoll v1 (siehe PROTOCOL.md).
 *
 * Diese Datei ist absichtlich eigenständig (nur node:crypto) und wird in jede angebundene App kopiert.
 * Der Test mit dem festen Testvektor in protocol.test.ts muss in jeder Kopie grün sein, damit die Kopien nicht auseinanderlaufen.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export const PROTOCOL_VERSION = 1
/** Header mit der Signatur: „t=<unix-sekunden>,v1=<hex-hmac>“ */
export const SIGNATURE_HEADER = 'x-hub-signature'
/** Header, mit dem eine App sich beim Hub ausweist (welches Geheimnis prüfen?) */
export const APP_HEADER = 'x-hub-app'
/** Erlaubte Uhrabweichung, danach gilt eine Signatur als abgelaufen (Schutz vor Wiederholung) */
export const MAX_SKEW_S = 300
/** Gültigkeit eines Verknüpfungscodes */
export const LINK_CODE_TTL_S = 300

const mac = (secret: string, text: string) => createHmac('sha256', secret).update(text, 'utf8').digest('hex')

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex')
  const bb = Buffer.from(b, 'hex')
  return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb)
}

/** Signiert eine Anfrage: Zeitstempel, Methode, Pfad inklusive Query und der rohe Body */
export function signRequest(secret: string, method: string, path: string, body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${mac(secret, `${timestamp}.${method.toUpperCase()}.${path}.${body}`)}`
}

export function verifyRequest(secret: string, header: string | undefined | null, method: string, path: string, body: string, now = Date.now() / 1000): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '')
  if (!m || !secret) return false
  const t = Number(m[1])
  if (Math.abs(now - t) > MAX_SKEW_S) return false
  return safeEqualHex(mac(secret, `${t}.${method.toUpperCase()}.${path}.${body}`), m[2] ?? '')
}

export interface LinkCodePayload {
  /** App-ID, z. B. „journal“ */
  app: string
  /** Nutzer-ID in der App */
  sub: string
  /** Vom Hub erzeugter Zufallswert, den der Hub beim Einlösen mit seinem Cookie vergleicht */
  state: string
  /** Ablauf in Unix-Sekunden */
  exp: number
}

/** Kurzlebiger, signierter Code, mit dem eine App dem Hub sagt: „Dieser Nutzer bin ich bei mir“ */
export function signLinkCode(secret: string, payload: LinkCodePayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${body}.${mac(secret, `link.${body}`)}`
}

export function verifyLinkCode(secret: string, code: string, now = Date.now() / 1000): LinkCodePayload | null {
  const [body, sig] = code.split('.')
  if (!body || !sig || !/^[0-9a-f]{64}$/.test(sig) || !secret) return null
  if (!safeEqualHex(mac(secret, `link.${body}`), sig)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as LinkCodePayload
    if (typeof p.app !== 'string' || typeof p.sub !== 'string' || typeof p.state !== 'string' || typeof p.exp !== 'number') return null
    return p.exp >= now ? p : null
  } catch {
    return null
  }
}

// ---------- Manifest ----------
export type FieldType = 'string' | 'number' | 'date'

export interface ManifestField {
  key: string
  label: string
  type: FieldType
  /** Feste Werte, die das Feld annehmen kann (für Filter im Hub), z. B. Mahlzeiten */
  options?: { value: string; label: string }[]
}
export interface ManifestTrigger { id: string; label: string; description?: string; fields: ManifestField[] }
export interface ManifestInput {
  key: string
  label: string
  type: FieldType
  required?: boolean
  /** Auswahlliste, die der Hub bei der App abfragt (GET /api/hub/options/<optionsFrom>) */
  optionsFrom?: string
}
export interface ManifestAction { id: string; label: string; description?: string; inputs: ManifestInput[] }
export interface Manifest {
  protocol: typeof PROTOCOL_VERSION
  app: string
  name: string
  description?: string
  /** Seite in der App, auf der der Nutzer der Verknüpfung zustimmt (bekommt ?state=…) */
  connectPath: string
  triggers: ManifestTrigger[]
  actions: ManifestAction[]
}

/** Event, das eine App an POST /api/events des Hubs schickt */
export interface HubEventEnvelope {
  /** Nutzer-ID in der sendenden App */
  userId: string
  event: {
    /** Eindeutig in der App, z. B. die ID des gespeicherten Eintrags; doppelte IDs werden ignoriert */
    id: string
    type: string
    occurredAt: string
    data: Record<string, unknown>
  }
}

/** Aufruf einer Aktion, den der Hub an POST /api/hub/actions/<id> der App schickt */
export interface HubActionRequest {
  userId: string
  input: Record<string, unknown>
  deliveryId: string
}
