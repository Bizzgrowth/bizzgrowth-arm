import type { CopilotConfirmState } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import { type CopilotBench, copilotBench } from '../../support/copilot'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * (COPILOTO-REGLAS B7) — Configuración › Notificaciones › Copiloto del equipo › «Confirmar
 * con emojis»: valores por defecto, guardar (normaliza tonos de piel y repetidos), validación
 * (solo emojis, máx. 10, un emoji no puede estar en las dos listas), «Restaurar», auditoría,
 * permisos (`settings:manage`: asesor 403, «solo lectura» 404) y aislamiento (cada inmobiliaria
 * tiene la suya; la de otra no se ve ni se toca).
 */

const URL = '/v1/tenant/copilot/confirm'
let b: CopilotBench

const DEFAULTS = {
  yes: ['👍', '✅', '✔️', '👌'],
  no: ['👎', '❌', '🚫'],
  asReaction: true,
  asMessage: true,
}

beforeAll(async () => {
  b = await copilotBench()
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('guardar y leer', () => {
  it('sin guardar: los valores por defecto (👍 ✅ ✔️ 👌 / 👎 ❌ 🚫, ambas vías)', async () => {
    const res = await b.A.client.get<CopilotConfirmState>(URL)
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ config: DEFAULTS, updatedAt: null })
  })

  it('guarda normalizado (sin tono de piel, sin repetidos) y lo audita', async () => {
    const res = await b.A.client.put<CopilotConfirmState>(URL, {
      yes: ['👍🏽', '🔥', '👍', '🔥'],
      no: ['❌'],
      asReaction: false,
      asMessage: true,
    })
    expect(res.status).toBe(200)
    expect(res.body.data.config).toEqual({
      yes: ['👍', '🔥'],
      no: ['❌'],
      asReaction: false,
      asMessage: true,
    })
    expect(res.body.data.updatedAt).not.toBeNull()
    const [log] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot.confirm_emojis_updated' order by created_at desc limit 1`
    expect(log?.diff).toMatchObject({
      yes: { from: '👍 ✅ ✔️ 👌', to: '👍 🔥' },
      asReaction: { from: true, to: false },
      first_save: true,
    })
  })

  it('«Restaurar» = guardar los valores por defecto', async () => {
    const res = await b.A.client.put<CopilotConfirmState>(URL, DEFAULTS)
    expect(res.body.data.config).toEqual(DEFAULTS)
  })
})

describe('validación (400 con el campo exacto)', () => {
  const bad: [string, Record<string, unknown>][] = [
    ['texto en vez de emoji', { yes: ['si'] }],
    ['un número (se usan para elegir opciones)', { yes: ['1'] }],
    ['dos emojis en una casilla', { yes: ['👍👎'] }],
    [
      'más de 10 por lista',
      { yes: ['👍', '✅', '✔️', '👌', '🙌', '👏', '🔥', '💯', '🆗', '🤝', '😀'] },
    ],
    ['el mismo emoji en las dos listas (con otro tono)', { no: ['👍🏿', '❌'] }],
    ['campos de más', { color: 'rojo' }],
  ]
  for (const [name, patch] of bad) {
    it(name, async () => {
      const res = await b.A.client.put(URL, { ...DEFAULTS, ...patch })
      expect(res.status).toBe(400)
    })
  }

  it('el error de las dos listas lo explica', async () => {
    const res = await b.A.client.put<unknown>(URL, { ...DEFAULTS, no: ['👍'] })
    expect(JSON.stringify(res.body)).toContain('no puede confirmar y cancelar a la vez')
  })
})

describe('permisos y aislamiento', () => {
  it('asesor 403; «solo lectura» 404 genérico', async () => {
    const agent = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'agent')
    const ro = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'read_only')
    for (const [c, denied] of [
      [agent.client, 403],
      [ro.client, 404],
    ] as const) {
      expect((await c.get(URL)).status).toBe(denied)
      const put = await c.put(URL, DEFAULTS)
      expect(put.status).toBe(denied)
      if (denied === 404) expect(put.body).toMatchObject(GENERIC_NOT_FOUND)
    }
  })

  it('cada inmobiliaria tiene la suya: lo que guarda B no cambia la de A ni al revés', async () => {
    await b.A.client.put(URL, { ...DEFAULTS, yes: ['🔥'] })
    const fromB = await b.B.client.get<CopilotConfirmState>(URL)
    expect(fromB.body.data).toEqual({ config: DEFAULTS, updatedAt: null })
    await b.B.client.put(URL, { ...DEFAULTS, yes: ['💯'] })
    const fromA = await b.A.client.get<CopilotConfirmState>(URL)
    expect(fromA.body.data.config.yes).toEqual(['🔥'])
    const rows = await b.t.admin<{ tenant_id: string }[]>`
      select tenant_id from public.message_formats where kind = 'copilot_confirm'
        and tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
    expect(rows).toHaveLength(2)
  })
})
