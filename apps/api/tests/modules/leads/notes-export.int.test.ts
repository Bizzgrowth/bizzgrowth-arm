import type { LeadDetail, LeadNote } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * notas del equipo con autor y fecha, y CSV del listado de leads: permisos por rol (paridad
 * con la API), aislamiento entre inmobiliarias, auditoría, fusión de leads y filtros respetados.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let agent2: { client: Client; id: string }
let reader: Client

let seq = 0
const phone = () => `312${String(2_000_000 + Math.floor(Math.random() * 7_000_000) + seq++)}`

async function createLead(c: Client, body: Record<string, unknown> = {}) {
  const res = await c.post<LeadDetail>('/v1/leads', {
    dataAuthorization: true,
    phone: phone(),
    ...body,
  })
  if (res.status !== 201) throw new Error(`crear lead falló: ${JSON.stringify(res.body)}`)
  return res.body.data
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Notas A ${uniq()}`)
  B = await registerTenant(t.app, `Notas B ${uniq()}`)
  agent = await addMember(t, A.client, 'agent', 'Ana Asesora')
  agent2 = await addMember(t, A.client, 'agent', 'Beto Asesor')
  reader = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('notas del equipo con autor y fecha', () => {
  it('firma con quien la escribe, la lista la más nueva primero y queda en la auditoría', async () => {
    const lead = await createLead(A.client)
    const first = await agent.client.post<LeadNote>(`/v1/leads/${lead.id}/notes`, {
      body: '  Prefiere visitas en la tarde  ',
    })
    expect(first.status).toBe(201)
    expect(first.body.data).toMatchObject({
      leadId: lead.id,
      body: 'Prefiere visitas en la tarde',
      authorId: agent.id,
      authorName: 'Ana Asesora',
    })
    expect(Date.parse(first.body.data.createdAt)).toBeGreaterThan(Date.now() - 60_000)
    await agent2.client.post(`/v1/leads/${lead.id}/notes`, { body: 'Llamar el lunes' })

    for (const c of [A.client, agent.client, reader]) {
      const list = await c.get<{ items: LeadNote[] }>(`/v1/leads/${lead.id}/notes`)
      expect(list.status).toBe(200)
      expect(list.body.data.items.map((n) => [n.body, n.authorName])).toEqual([
        ['Llamar el lunes', 'Beto Asesor'],
        ['Prefiere visitas en la tarde', 'Ana Asesora'],
      ])
      // cada nota trae la foto actual de su autor (null si no tiene).
      expect(list.body.data.items.every((n) => n.authorAvatarUrl === null)).toBe(true)
    }
    const audits = await t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log
       where tenant_id = ${A.tenantId} and action = 'lead.note_added' and entity_id = ${lead.id}`
    expect(audits).toHaveLength(2)
    // La auditoría no copia el texto de la nota (puede traer datos personales).
    expect(JSON.stringify(audits)).not.toContain('Llamar el lunes')
  })

  it('solo lectura lee pero no escribe ni borra; vacía o muy larga → 400', async () => {
    const lead = await createLead(A.client)
    const note = (await A.client.post<LeadNote>(`/v1/leads/${lead.id}/notes`, { body: 'Hola' }))
      .body.data
    expect((await reader.post(`/v1/leads/${lead.id}/notes`, { body: 'x' })).status).toBe(403)
    expect((await reader.del(`/v1/leads/${lead.id}/notes/${note.id}`)).status).toBe(403)
    expect((await A.client.post(`/v1/leads/${lead.id}/notes`, { body: '   ' })).status).toBe(400)
    expect(
      (await A.client.post(`/v1/leads/${lead.id}/notes`, { body: 'a'.repeat(2001) })).status,
    ).toBe(400)
  })

  it('borra su autor o un administrador; la nota de otro asesor es el mismo 404', async () => {
    const lead = await createLead(A.client)
    const mine = (await agent.client.post<LeadNote>(`/v1/leads/${lead.id}/notes`, { body: 'mía' }))
      .body.data
    const adminNote = (
      await A.client.post<LeadNote>(`/v1/leads/${lead.id}/notes`, { body: 'del admin' })
    ).body.data
    // Otro asesor: no es su nota → 404 (como si no existiera).
    const other = await agent2.client.del(`/v1/leads/${lead.id}/notes/${mine.id}`)
    expect(other.status).toBe(404)
    const nope = await agent2.client.del(
      `/v1/leads/${lead.id}/notes/00000000-0000-4000-8000-000000000000`,
    )
    expect(nope.status).toBe(404)
    expect(nope.body.error.message).toBe(other.body.error.message)
    // Su autor sí; un asesor no borra la del administrador; el administrador borra cualquiera.
    expect((await agent.client.del(`/v1/leads/${lead.id}/notes/${mine.id}`)).status).toBe(200)
    expect((await agent.client.del(`/v1/leads/${lead.id}/notes/${adminNote.id}`)).status).toBe(404)
    const own = (
      await agent2.client.post<LeadNote>(`/v1/leads/${lead.id}/notes`, { body: 'de Beto' })
    ).body.data
    expect((await A.client.del(`/v1/leads/${lead.id}/notes/${own.id}`)).status).toBe(200)
    const left = await A.client.get<{ items: LeadNote[] }>(`/v1/leads/${lead.id}/notes`)
    expect(left.body.data.items.map((n) => n.body)).toEqual(['del admin'])
  })

  it('otra inmobiliaria: lead y notas son 404', async () => {
    const lead = await createLead(A.client)
    const note = (await A.client.post<LeadNote>(`/v1/leads/${lead.id}/notes`, { body: 'privada' }))
      .body.data
    expect((await B.client.get(`/v1/leads/${lead.id}/notes`)).status).toBe(404)
    expect((await B.client.post(`/v1/leads/${lead.id}/notes`, { body: 'x' })).status).toBe(404)
    expect((await B.client.del(`/v1/leads/${lead.id}/notes/${note.id}`)).status).toBe(404)
  })

  it('al fusionar dos leads las notas pasan al que queda con su autor y fecha', async () => {
    const main = await createLead(A.client, { name: 'Principal' })
    const dup = await createLead(A.client, { name: 'Duplicado' })
    await agent.client.post(`/v1/leads/${dup.id}/notes`, { body: 'nota del duplicado' })
    await A.client.post(`/v1/leads/${main.id}/notes`, { body: 'nota del principal' })
    const merged = await A.client.post(`/v1/leads/${main.id}/merge`, {
      sourceLeadId: dup.id,
      confirm: true,
    })
    expect(merged.status).toBe(200)
    const list = await A.client.get<{ items: LeadNote[] }>(`/v1/leads/${main.id}/notes`)
    expect(list.body.data.items.map((n) => n.body).sort()).toEqual([
      'nota del duplicado',
      'nota del principal',
    ])
    const moved = list.body.data.items.find((n) => n.body === 'nota del duplicado')
    expect(moved).toMatchObject({ authorId: agent.id, authorName: 'Ana Asesora', leadId: main.id })
  })
})

describe('CSV del listado de leads', () => {
  const csv = (res: { body: unknown }) => String(res.body)
  /*
   * etiqueta de búsqueda SOLO con letras. `uniq()` es base 36 y en ~1 de cada 5 corridas
   * trae 3 o más dígitos («a3k47z»); la búsqueda de leads también busca esos dígitos juntos en
   * los teléfonos («347», como «300 012» → «300012») y coincidía con el teléfono aleatorio
   * de otro lead del tenant: el CSV traía una fila de más (~1 % por prueba, con o sin carga).
   */
  const tagSinDigitos = () =>
    Array.from({ length: 8 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join(
      '',
    )

  it('administrador y asesor descargan con BOM, `;` y los filtros activos; solo lectura no', async () => {
    const tag = tagSinDigitos()
    const nuevo = await createLead(A.client, { name: `Nuevo ${tag}`, tags: ['csv'] })
    const ganado = await createLead(A.client, { name: `Ganado ${tag}`, status: 'won' })
    for (const c of [A.client, agent.client]) {
      const all = await c.get(`/v1/leads/export?search=${tag}`)
      expect(all.status).toBe(200)
      expect(all.headers.get('content-type')).toContain('text/csv')
      expect(all.headers.get('content-disposition')).toMatch(
        /attachment; filename="leads-\d{4}-\d{2}-\d{2}\.csv"/,
      )
      expect(all.headers.get('cache-control')).toBe('no-store')
      const text = csv(all)
      expect(text.startsWith('Nombre;Teléfono;Correo;Canal;')).toBe(true)
      expect(text).toContain(`Nuevo ${tag}`)
      expect(text).toContain(`Ganado ${tag}`)
      expect(all.headers.get('x-export-count')).toBe('2')
      // Filtro de estado: solo el ganado.
      const won = csv(await c.get(`/v1/leads/export?search=${tag}&status=won`))
      expect(won).toContain(`Ganado ${tag}`)
      expect(won).not.toContain(`Nuevo ${tag}`)
      expect(won).toContain('Ganado;')
    }
    expect(nuevo.id).not.toBe(ganado.id)
    expect((await reader.get('/v1/leads/export')).status).toBe(403)
    // El BOM de UTF-8 va en los bytes (`res.text()` lo descarta): Excel reconoce así las tildes.
    const raw = await t.app.request('/v1/leads/export', {
      headers: { Cookie: A.client.cookie, Origin: ORIGIN },
    })
    expect([...new Uint8Array(await raw.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  })

  it('no incluye leads de otra inmobiliaria y neutraliza fórmulas de hoja de cálculo', async () => {
    const tag = tagSinDigitos()
    await createLead(B.client, { name: `Ajeno ${tag}` })
    await createLead(A.client, { name: `=HYPERLINK("http://x.test") ${tag}` })
    const text = csv(await A.client.get(`/v1/leads/export?search=${tag}`))
    expect(text).not.toContain('Ajeno')
    expect(text).toContain(`'=HYPERLINK`)
    expect(text).not.toMatch(/;=HYPERLINK|^=HYPERLINK/m)
  })

  it('queda en la auditoría con los filtros y cuántas filas salieron', async () => {
    const tag = tagSinDigitos()
    await createLead(A.client, { name: `Auditado ${tag}` })
    await A.client.get(`/v1/leads/export?search=${tag}`)
    const rows = await t.admin<{ diff: { count: number; filters: { search?: string } } }[]>`
      select diff from public.audit_log
       where tenant_id = ${A.tenantId} and action = 'lead.list_exported'
         and diff->'filters'->>'search' = ${tag}`
    expect(rows).toHaveLength(1)
    expect(rows[0]?.diff.count).toBe(1)
  })

  it('los parámetros inválidos son 400 y la ruta no se confunde con /:id', async () => {
    expect((await A.client.get('/v1/leads/export?sort=password')).status).toBe(400)
    expect((await A.client.get('/v1/leads/export')).status).toBe(200)
  })
})
