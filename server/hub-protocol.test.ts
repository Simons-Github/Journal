// Fester Testvektor: identisch in jeder App, die protocol.ts kopiert. Schlägt er fehl, ist die Kopie abgewichen.
import { describe, expect, it } from 'vitest'
import { signLinkCode, signRequest, verifyLinkCode, verifyRequest } from './hub-protocol.js'

const SECRET = 'test-secret'
const T = 1700000000
const PATH = '/api/hub/actions/complete_habit'
const BODY = '{"a":1}'
const SIGNATURE = 't=1700000000,v1=35cb354d93ba2f30c981a34dcea1b9eebea74416a61fdbb12d92d8e48b9679d2'
const CODE = 'eyJhcHAiOiJqb3VybmFsIiwic3ViIjoidTEiLCJzdGF0ZSI6InMxIiwiZXhwIjoxNzAwMDAwMzAwfQ.f3aa0a9cafb01b830f3dc801f25a3b0c281c85faa725fc9d05e4acdffad665ee'

describe('hub protocol v1', () => {
  it('signs requests like the fixed test vector', () => {
    expect(signRequest(SECRET, 'post', PATH, BODY, T)).toBe(SIGNATURE)
  })

  it('verifies a valid signature and rejects tampering', () => {
    expect(verifyRequest(SECRET, SIGNATURE, 'POST', PATH, BODY, T + 10)).toBe(true)
    expect(verifyRequest(SECRET, SIGNATURE, 'POST', PATH, '{"a":2}', T)).toBe(false)
    expect(verifyRequest(SECRET, SIGNATURE, 'POST', '/api/hub/actions/create_task', BODY, T)).toBe(false)
    expect(verifyRequest('other-secret', SIGNATURE, 'POST', PATH, BODY, T)).toBe(false)
    expect(verifyRequest(SECRET, undefined, 'POST', PATH, BODY, T)).toBe(false)
    expect(verifyRequest('', SIGNATURE, 'POST', PATH, BODY, T)).toBe(false)
  })

  it('rejects signatures outside the time window', () => {
    expect(verifyRequest(SECRET, SIGNATURE, 'POST', PATH, BODY, T + 301)).toBe(false)
    expect(verifyRequest(SECRET, SIGNATURE, 'POST', PATH, BODY, T - 301)).toBe(false)
  })

  it('creates and checks link codes like the fixed test vector', () => {
    const payload = { app: 'journal', sub: 'u1', state: 's1', exp: T + 300 }
    expect(signLinkCode(SECRET, payload)).toBe(CODE)
    expect(verifyLinkCode(SECRET, CODE, T)).toEqual(payload)
    expect(verifyLinkCode(SECRET, CODE, T + 301)).toBeNull()
    expect(verifyLinkCode('other-secret', CODE, T)).toBeNull()
    expect(verifyLinkCode(SECRET, CODE.replace('.f3', '.f4'), T)).toBeNull()
    expect(verifyLinkCode(SECRET, 'garbage', T)).toBeNull()
  })
})
