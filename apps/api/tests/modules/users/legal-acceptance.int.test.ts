import {
  type ApiKeyCreated,
  type AuthSession,
  CONSENT_TEXTS,
  LEGAL_DOCUMENTS,
  type LegalAcceptanceResult,
  legalAcceptanceResultSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { consentTextSha256 } from '../../../src/modules/consents/record'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'
import { addMember, MEMBER_PASSWORD } from './team.test-helper'

/*
 * Aceptación de términos y autorización de datos de la PROPIA cuenta del panel
 * (`panel_account`, Ley 1581). La sesión indica `legalAcceptanceRequired` mientras el usuario no
 * tenga la aceptación con la versión VIGENTE del texto y de los términos; la da él mismo con
 * `POST /v1/users/me/legal-acceptance`, que guarda versión + SHA-256, IP, navegador y canal `web`.
 */

const URL = '/v1/users/me/legal-acceptance'
const UA = 'Mozilla/5.0 (prueba)'
const CURRENT = CONSENT_TEXTS.panel_account.version
const TERMS_VERSION = LEGAL_DOCUMENTS.terms.version

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

async function sessionOf(client: Client): Promise<AuthSession> {
  return (await client.get('/auth/get-session')).body as unknown as AuthSession
}

function accept(client: Client, body: unknown = { accepted: true, consentVersion: CURRENT }) {
  return client.call<LegalAcceptanceResult>('POST', URL, {
    json: body,
    headers: { 'user-agent': UA, 'x-forwarded-for': '203.0.113.105' },
  })
}

async function panelRows(userId: string) {
  return t.admin<Record<string, unknown>[]>`
    select tenant_id, subject_type, purpose, channel, consent_version, text_sha256, document,
           document_version, host(ip) as ip, user_agent
      from public.consent_records
     where subject_type = 'user' and subject_id = ${userId} and purpose = 'panel_account'
     order by created_at`
}

/** Evidencia antigua insertada a mano (como si se hubiera aceptado con otra versión). */
async function insertOld(
  tenantId: string,
  userId: string,
  consentVersion: string,
  documentVersion: string,
) {
  await t.admin`
    insert into public.consent_records
      (tenant_id, subject_type, subject_id, purpose, channel, consent_version, text_sha256,
       document, document_version)
    values (${tenantId}, 'user', ${userId}, 'panel_account', 'web', ${consentVersion},
            ${'0'.repeat(64)}, 'terms', ${documentVersion})`
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Legal A ${uniq()}`)
  B = await registerTenant(t.app, `Legal B ${uniq()}`)
}, 60_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('aceptación legal de la propia cuenta', () => {
  it('sin aceptación la sesión la pide; al aceptar queda la evidencia y deja de pedirla', async () => {
    const before = await sessionOf(A.client)
    expect(before.session.legalAcceptanceRequired).toBe(true)

    const res = await accept(A.client)
    expect(res.status).toBe(200)
    if (!res.body.success) throw new Error('respuesta de error')
    expect(legalAcceptanceResultSchema.parse(res.body.data)).toEqual({
      consentVersion: CURRENT,
      documentVersion: TERMS_VERSION,
      alreadyAccepted: false,
    })

    const userId = before.user.id
    expect(await panelRows(userId)).toEqual([
      {
        tenant_id: A.tenantId,
        subject_type: 'user',
        purpose: 'panel_account',
        channel: 'web',
        consent_version: CURRENT,
        text_sha256: consentTextSha256('panel_account'),
        document: 'terms',
        document_version: TERMS_VERSION,
        ip: '203.0.113.105',
        user_agent: UA,
      },
    ])
    expect((await sessionOf(A.client)).session.legalAcceptanceRequired).toBeUndefined()

    // Idempotente: un segundo envío no duplica la evidencia.
    const again = await accept(A.client)
    expect(again.status).toBe(200)
    if (!again.body.success) throw new Error('respuesta de error')
    expect(again.body.data.alreadyAccepted).toBe(true)
    expect(await panelRows(userId)).toHaveLength(1)
  })

  it('una aceptación de otra versión del texto o de los términos no cuenta: se pide de nuevo', async () => {
    const textOld = await addMember(t, A.client, 'agent', 'Texto antiguo')
    await insertOld(A.tenantId, textOld.id, 'panel-cuenta/1', TERMS_VERSION)
    expect((await sessionOf(textOld.client)).session.legalAcceptanceRequired).toBe(true)

    const termsOld = await addMember(t, A.client, 'agent', 'Términos antiguos')
    await insertOld(A.tenantId, termsOld.id, CURRENT, '0.9')
    expect((await sessionOf(termsOld.client)).session.legalAcceptanceRequired).toBe(true)

    const res = await accept(textOld.client)
    expect(res.status).toBe(200)
    if (!res.body.success) throw new Error('respuesta de error')
    expect(res.body.data.alreadyAccepted).toBe(false)
    const rows = await panelRows(textOld.id)
    expect(rows.map((r) => r.consent_version)).toEqual(['panel-cuenta/1', CURRENT])
    expect((await sessionOf(textOld.client)).session.legalAcceptanceRequired).toBeUndefined()
  })

  it('solo acepta la versión vigente que leyó, explícitamente y sin campos de más', async () => {
    const member = await addMember(t, A.client, 'agent', 'Validación')
    expect((await accept(member.client, { accepted: false, consentVersion: CURRENT })).status).toBe(
      400,
    )
    expect((await accept(member.client, { consentVersion: CURRENT })).status).toBe(400)
    const extra = await accept(member.client, {
      accepted: true,
      consentVersion: CURRENT,
      userId: A.userId,
    })
    expect(extra.status).toBe(400)
    const outdated = await accept(member.client, {
      accepted: true,
      consentVersion: 'panel-cuenta/1',
    })
    expect(outdated.status).toBe(409)
    expect(await panelRows(member.id)).toHaveLength(0)
    expect((await sessionOf(member.client)).session.legalAcceptanceRequired).toBe(true)
  })

  it('todos los roles con sesión aceptan la suya; API key → 404 y sin sesión → 401', async () => {
    for (const role of ['agent', 'read_only'] as const) {
      const m = await addMember(t, A.client, role, `Rol ${role}`)
      const res = await accept(m.client)
      expect(res.status, role).toBe(200)
      expect(await panelRows(m.id)).toHaveLength(1)
      expect((await sessionOf(m.client)).session.legalAcceptanceRequired, role).toBeUndefined()
    }
    const key = await A.client.post<ApiKeyCreated>('/v1/api-keys', {
      name: 'legal prueba',
      scopes: ['write'],
    })
    expect(key.status).toBe(201)
    const viaKey = await t.app.request(URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key.body.success ? key.body.data.key : ''}`,
        'Content-Type': 'application/json',
        Origin: ORIGIN,
      },
      body: JSON.stringify({ accepted: true, consentVersion: CURRENT }),
    })
    expect(viaKey.status).toBe(404)
    expect((await accept(new Client(t.app))).status).toBe(401)
  })

  it('aislamiento: la aceptación es del usuario y de SU inmobiliaria', async () => {
    const userB = B.userId
    // Una fila con el usuario de B pero el tenant de A no le vale a B.
    await insertOld(A.tenantId, userB, CURRENT, TERMS_VERSION)
    expect((await sessionOf(B.client)).session.legalAcceptanceRequired).toBe(true)
    // Que A haya aceptado no cambia nada para B.
    expect((await sessionOf(A.client)).session.legalAcceptanceRequired).toBeUndefined()

    expect((await accept(B.client)).status).toBe(200)
    const rows = await panelRows(userB)
    expect(rows.map((r) => r.tenant_id)).toEqual([A.tenantId, B.tenantId])
    expect((await sessionOf(B.client)).session.legalAcceptanceRequired).toBeUndefined()
    // La evidencia de B no aparece en el listado de A (ni la de A en el de B).
    const listB = await B.client.get<{ items: { subjectId: string | null }[] }>(
      '/v1/consents?subjectType=user&pageSize=50',
    )
    expect(listB.status).toBe(200)
    if (!listB.body.success) throw new Error('respuesta de error')
    expect(listB.body.data.items.map((r) => r.subjectId)).toEqual([userB])
  })

  it('quien activó su cuenta con la casilla de la invitación no tiene que aceptar otra vez', async () => {
    const email = `invitado-${uniq()}@${TEST_DOMAIN}`
    const inv = await A.client.post('/v1/users/invite', {
      email,
      fullName: 'Con casilla',
      role: 'agent',
    })
    expect(inv.status).toBe(201)
    const reset = await new Client(t.app).call('POST', '/auth/reset-password', {
      json: {
        token: tokenFromOutbox(t.outbox, email),
        newPassword: MEMBER_PASSWORD,
        acceptLegal: true,
      },
    })
    expect(reset.status).toBe(200)
    const client = new Client(t.app)
    await client.signIn(email, MEMBER_PASSWORD)
    expect((await sessionOf(client)).session.legalAcceptanceRequired).toBeUndefined()
  })
})
