import type { EscalationListItem, LeadListItem, Paginated } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { urls } from '../../support/db/helpers'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * (migración 0250): la búsqueda de los listados compara con LIKE sobre columnas GENERADAS ya
 * normalizadas (`search_text`, `search_address`), sin unaccent por fila. Se comprueba:
 *  - que devuelve lo mismo que la expresión anterior sin tildes (`unaccent(lower(campos))
 *    ILIKE unaccent(lower('%x%'))`), con mayúsculas, tildes, parciales, comodines y teléfonos;
 *  - que la RLS sigue aislando a cada inmobiliaria por esta vía (lista y total), y que el
 *    catálogo público no busca por la dirección ni puede leer `search_address`.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let app: ReturnType<typeof createSqlClient>
const M = uniq()

type Named = { id: string }

beforeAll(async () => {
  t = await buildIntApp()
  app = createSqlClient(urls().app, { max: 2 })
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  await t.admin`
    insert into public.leads (tenant_id, name, email, phone, channel, channel_user_id, channel_handle) values
      (${A.tenantId}, ${`José Pérez Ñúñez ${M}`}, ${`jose.${M}@correo.test`}, '+573001112233', 'whatsapp', null, null),
      (${A.tenantId}, ${`ANA MARÍA Gómez ${M}`}, null, '+573004445566', 'whatsapp', null, null),
      (${A.tenantId}, ${`Insta ${M}`}, null, null, 'instagram', ${`ig-${M}`}, ${`@paola_50%_${M}`}),
      (${B.tenantId}, ${`Bárbara Secreta ${M}`}, ${`barbara.${M}@correo.test`}, '+573007778899', 'whatsapp', null, null)`
  await t.admin`
    insert into public.owners (tenant_id, name, phone, email) values
      (${A.tenantId}, ${`Ramón Gutiérrez ${M}`}, '+576011112222', null),
      (${B.tenantId}, ${`Propietaria Ajena ${M}`}, '+576033334444', ${`ajena.${M}@correo.test`})`
  await t.admin`
    insert into public.properties (tenant_id, title, description, property_type, operation_type, price, city, state, zone, address, status, images) values
      (${A.tenantId}, ${`Casa en Chapinero ${M}`}, 'Hermosa casa con jardín y balcón', 'house', 'sale', 300000000, 'Bogotá', 'Cundinamarca', 'Chapinero', ${`Calle 93 # 11-${M}`}, 'active', '{https://img.ejemplo.test/1.jpg}'),
      (${B.tenantId}, ${`Penthouse Exclusivo ${M}`}, 'Vista única', 'apartment', 'sale', 900000000, 'Medellín', 'Antioquia', 'El Poblado', ${`Carrera 43A # 1-${M}`}, 'active', '{https://img.ejemplo.test/2.jpg}')`
  const [lead] = await t.admin<Named[]>`
    select id from public.leads where tenant_id = ${A.tenantId} and name like ${`José%${M}`}`
  await t.admin`
    insert into public.escalations (tenant_id, reason, reporter_name, lead_id) values
      (${A.tenantId}, 'unanswered', ${`Señora Íñiga ${M}`}, ${lead?.id ?? null}),
      (${B.tenantId}, 'unanswered', ${`Reporte Ajeno ${M}`}, null)`
  // A visible en el portal (activa, publicada y con contacto) para el control positivo.
  await t.admin`
    update public.tenants set status = 'active', portal_enabled = true,
      public_settings = coalesce(public_settings, '{}'::jsonb) || '{"whatsapp_contact": "+573009998877"}'::jsonb
    where id = ${A.tenantId}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await app.end({ timeout: 5 })
  await t.close()
})

const q = (s: string) => encodeURIComponent(s)

async function leadNames(client: typeof A.client, search: string) {
  const res = await client.get<Paginated<LeadListItem>>(
    `/v1/leads?pageSize=100&search=${q(search)}`,
  )
  expect(res.status).toBe(200)
  return { names: res.body.data.items.map((l) => l.name ?? ''), total: res.body.data.total }
}

/** Ids de leads del tenant según la expresión ANTERIOR (sin tildes), como referencia. */
async function previousLeadIds(tenantId: string, search: string): Promise<string[]> {
  const pattern = `%${search.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`
  const rows = await t.admin<Named[]>`
    select id from public.leads where tenant_id = ${tenantId}
      and public.unaccent('public.unaccent'::regdictionary, lower(coalesce(name, '') || chr(31) || coalesce(email, '') || chr(31) || coalesce(phone, '') || chr(31) || coalesce(channel_handle, '')))
          ilike public.unaccent('public.unaccent'::regdictionary, ${pattern})
    order by id`
  return rows.map((r) => r.id)
}

describe('Búsqueda sobre columnas normalizadas', () => {
  it('las funciones normalizan sin tildes ni mayúsculas y escapan comodines', async () => {
    const [r] = await t.admin<{ n: string; p: string; nul: string | null }[]>`
      select public.search_normalize('ÁÉÍÓÚ Ñandú Gómez') as n,
             public.search_like_pattern('50%_a\\B') as p,
             public.search_normalize(null) as nul`
    expect(r).toEqual({ n: 'aeiou nandu gomez', p: '%50\\%\\_a\\\\b%', nul: null })
  })

  it('las columnas generadas se recalculan al editar (y no se pueden fijar a mano)', async () => {
    const [row] = await t.admin<{ id: string; s: string }[]>`
      select id, search_text as s from public.owners where tenant_id = ${A.tenantId} and name like ${`Ramón%${M}`}`
    expect(row?.s).toBe(`ramon gutierrez ${M.toLowerCase()}\u001f\u001f+576011112222`)
    await t.admin`update public.owners set email = ${`RAMON.${M}@Correo.test`} where id = ${row?.id ?? ''}`
    const [after] = await t.admin<
      { s: string }[]
    >`select search_text as s from public.owners where id = ${row?.id ?? ''}`
    expect(after?.s).toContain(`ramon.${M.toLowerCase()}@correo.test`)
    await expect(
      t.admin`update public.owners set search_text = 'x' where id = ${row?.id ?? ''}`,
    ).rejects.toThrow(/only be updated to DEFAULT/)
  })

  it('leads: mismas filas que la expresión anterior sin tildes, con mayúsculas, parciales y teléfono', async () => {
    const cases = [
      'jose perez',
      'PÉREZ ñuñez',
      'nunez',
      'ana maría',
      'GOMEZ',
      `${M}`,
      `jose.${M}@correo`,
      '300 111 22',
      '@paola_50%',
      '50%_',
      '%',
      '_',
      'zzzz-no-existe',
    ]
    for (const search of cases) {
      const { names, total } = await leadNames(A.client, search)
      const expected = await previousLeadIds(A.tenantId, search)
      const digits = search.replace(/\D/g, '')
      // Teléfono escrito con espacios: además de la expresión anterior, por sus dígitos.
      const extra =
        digits.length >= 3 && digits !== search ? await previousLeadIds(A.tenantId, digits) : []
      const want = new Set([...expected, ...extra])
      expect(total, search).toBe(want.size)
      expect(names.length, search).toBe(want.size)
    }
    expect((await leadNames(A.client, 'jose perez')).names).toEqual([`José Pérez Ñúñez ${M}`])
    expect((await leadNames(A.client, '300 111 22')).names).toEqual([`José Pérez Ñúñez ${M}`])
    expect((await leadNames(A.client, '50%_')).names).toEqual([`Insta ${M}`])
    // Un % o _ del usuario es literal (no comodín).
    expect((await leadNames(A.client, '%')).names).toEqual([`Insta ${M}`])
    expect((await leadNames(A.client, '_')).names).toEqual([`Insta ${M}`])
  })

  it('RLS: cada inmobiliaria solo encuentra lo suyo (lista y total) en todos los listados', async () => {
    expect(await leadNames(A.client, 'barbara secreta')).toEqual({ names: [], total: 0 })
    expect((await leadNames(B.client, 'barbara secreta')).names).toEqual([`Bárbara Secreta ${M}`])
    const owners = await A.client.get<Paginated<Named>>(`/v1/owners?search=${q('ajena')}`)
    expect(owners.body.data.total).toBe(0)
    const ownersB = await B.client.get<Paginated<Named>>(`/v1/owners?search=${q('AJENA')}`)
    expect(ownersB.body.data.total).toBe(1)
    const props = await A.client.get<Paginated<Named>>(`/v1/properties?search=${q('penthouse')}`)
    expect(props.body.data.total).toBe(0)
    const esc = await A.client.get<Paginated<EscalationListItem>>(
      `/v1/escalations?search=${q('reporte ajeno')}`,
    )
    expect(esc.body.data.total).toBe(0)
    // Directo en la base como app_user con el contexto de A: el LIKE sobre la columna generada no
    // salta la política (ni en el conteo).
    const counts = await app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${A.tenantId}, true), set_config('app.role', 'admin', true)`
      const [r] = await tx<{ l: number; o: number; p: number; e: number }[]>`
        select (select count(*)::int from public.leads where search_text like ${`%${M}%`}) as l,
               (select count(*)::int from public.owners where search_text like ${`%${M}%`}) as o,
               (select count(*)::int from public.properties where search_text like ${`%${M}%`}) as p,
               (select count(*)::int from public.escalations where search_text like ${`%${M}%`}) as e`
      return r
    })
    expect(counts).toEqual({ l: 3, o: 1, p: 1, e: 1 })
  })

  it('propiedades (panel): título, descripción, zona y código sin tildes, y la dirección', async () => {
    for (const search of ['chapinero', 'JARDIN', 'balcón', 'bogota', `93 # 11-${M}`]) {
      const res = await A.client.get<Paginated<Named>>(`/v1/properties?search=${q(search)}`)
      expect(res.body.data.total, search).toBe(1)
    }
  })

  it('propietarios y escalaciones: sin tildes, por teléfono y por el lead de la escalación', async () => {
    const own = await A.client.get<Paginated<Named>>(`/v1/owners?search=${q('ramon gutierrez')}`)
    expect(own.body.data.total).toBe(1)
    const ownPhone = await A.client.get<Paginated<Named>>(`/v1/owners?search=${q('601 111')}`)
    expect(ownPhone.body.data.total).toBe(1)
    for (const search of ['senora iñiga', 'ESC-0', 'unanswered', 'josé pérez', '3001112233']) {
      const res = await A.client.get<Paginated<EscalationListItem>>(
        `/v1/escalations?search=${q(search)}`,
      )
      expect(
        res.body.data.items.map((e) => e.reporterName),
        search,
      ).toEqual([`Señora Íñiga ${M}`])
    }
  })

  it('catálogo público: busca en lo público, nunca por la dirección ni lee search_address', async () => {
    const rows = await app.begin(async (tx) => {
      await tx`set local role app_public`
      const count = async (search: string) => {
        const [r] = await tx<{ n: number }[]>`
          select count(*)::int as n from public.public_catalog_properties p
          where p.search_text like public.search_like_pattern(${search})`
        return r?.n
      }
      const found = await count(`chapinero ${M}`)
      const byAddress = await count(`93 # 11-${M}`)
      const denied = await tx
        .savepoint((sp) => sp`select search_address from public.properties limit 1`)
        .then(() => 'leyó')
        .catch((err: { code?: string }) => err.code)
      return { found, byAddress, denied }
    })
    expect(rows).toEqual({ found: 1, byAddress: 0, denied: '42501' })
  })
})
