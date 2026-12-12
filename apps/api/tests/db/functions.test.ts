import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, attempt, B, type Clients, connect, seed, vec } from '../support/db/helpers'

let c: Clients
const created: string[] = []

/** Tenant vacío para pruebas que necesitan contadores/datos desde cero (vía app_admin). */
async function freshTenant(prefix: string): Promise<{ tenantId: string; userId: string }> {
  const tenantId = randomUUID()
  const userId = randomUUID()
  const slug = `${prefix}-${tenantId.slice(0, 8)}`
  await c.admin.begin(async (tx) => {
    await tx`insert into public.tenants (id, name, slug) values (${tenantId}, ${prefix}, ${slug})`
    await tx`insert into auth."user" (id, name, email) values (${userId}, 'Admin', ${`${slug}@prueba.test`})`
    await tx`insert into public.users (id, tenant_id, email, full_name, role)
             values (${userId}, ${tenantId}, ${`${slug}@prueba.test`}, 'Admin', 'admin')`
  })
  created.push(tenantId)
  return { tenantId, userId }
}

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  for (const id of created) await c.admin`delete from public.tenants where id = ${id}`
  await c.admin`delete from auth."user" where email like '%@prueba.test'`
  await c.close()
})

describe('código de propiedad y ticket por tenant (concurrencia)', () => {
  it('20 inserciones paralelas => PROP-00001..PROP-00020 sin duplicados', async () => {
    const t = await freshTenant('codigos')
    const insert = (i: number) =>
      c.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${t.tenantId}, true), set_config('app.user_id', ${t.userId}, true),
                        set_config('app.role', 'admin', true)`
        const [row] = await tx`
          insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
          values (${t.tenantId}, ${`P${i}`}, 'house', 'sale', 1000, 'Medellín', 'Antioquia')
          returning property_code`
        return row?.property_code as string
      })
    const codes = await Promise.all(Array.from({ length: 20 }, (_, i) => insert(i)))
    const expected = Array.from({ length: 20 }, (_, i) => `PROP-${String(i + 1).padStart(5, '0')}`)
    expect([...codes].sort()).toEqual(expected)

    // Un código manual con el formato estándar adelanta el contador; el siguiente sigue desde ahí.
    await c.admin`insert into public.properties (tenant_id, property_code, title, property_type, operation_type, price, city, state)
                  values (${t.tenantId}, 'PROP-00050', 'manual', 'land', 'sale', 1, 'Medellín', 'Antioquia')`
    const [next] = await c.admin`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
      values (${t.tenantId}, 'auto', 'land', 'sale', 1, 'Medellín', 'Antioquia') returning property_code`
    expect(next?.property_code).toBe('PROP-00051')

    // El código es único por tenant, no global (A y B del seed también tienen PROP-00001).
    await expect(
      c.admin`insert into public.properties (tenant_id, property_code, title, property_type, operation_type, price, city, state)
              values (${t.tenantId}, 'PROP-00001', 'dup', 'land', 'sale', 1, 'Medellín', 'Antioquia')`,
    ).rejects.toMatchObject({ code: '23505' })
    const [same] =
      await c.admin`select count(*)::int as n from public.properties where property_code = 'PROP-00001'`
    expect(same?.n).toBeGreaterThanOrEqual(3)
  })

  it('10 escalaciones paralelas => ESC-00001..ESC-00010; prioridad por defecto normal', async () => {
    const t = await freshTenant('tickets')
    const insert = (i: number) =>
      c.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${t.tenantId}, true), set_config('app.role', 'agent', true)`
        const [row] = await tx`
          insert into public.escalations (tenant_id, reason) values (${t.tenantId}, ${`motivo-${i}`})
          returning ticket_number, priority`
        return row as { ticket_number: string; priority: string }
      })
    const rows = await Promise.all(Array.from({ length: 10 }, (_, i) => insert(i)))
    expect(rows.map((r) => r.ticket_number).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => `ESC-${String(i + 1).padStart(5, '0')}`),
    )
    expect(new Set(rows.map((r) => r.priority))).toEqual(new Set(['normal']))
  })

  it('el formato no trunca a partir de 100000 (defecto de lpad en v1)', async () => {
    const [r] =
      await c.admin`select public.format_counter('PROP-', 123456) as a, public.format_counter('ESC-', 7) as b`
    expect(r).toEqual({ a: 'PROP-123456', b: 'ESC-00007' })
  })
})

describe('límite de propiedades por plan', () => {
  it('los planes vigentes son ilimitados (NULL)', async () => {
    const [r] = await c.admin`
      select public.get_plan_property_limit('esencial') as e, public.get_plan_property_limit('premium') as p`
    expect(r).toEqual({ e: null, p: null })
  })

  // 0020_sin_limites_de_plan: el trigger se conserva pero NUNCA bloquea (alianza, sin planes);
  // si se activan los límites (`PLAN_LIMITS_ENABLED`) los aplica la API. La traducción del
  // mensaje de v1 a 402 sigue cubierta en middleware.test.ts.
  it('aunque una función devuelva un límite, el trigger ya no bloquea la inserción N+1', async () => {
    const t = await freshTenant('limite')
    await c.admin`update public.tenants set plan = 'premium' where id = ${t.tenantId}`
    const original =
      await c.owner`select pg_get_functiondef('public.get_plan_property_limit(text)'::regprocedure) as def`
    try {
      await c.owner.unsafe(`create or replace function public.get_plan_property_limit(p_plan text) returns integer
        language sql immutable as $$ select case p_plan when 'premium' then 2 else null end::integer $$`)
      const ins = (title: string) =>
        asTenant(c.app, { ...t, role: 'admin' }, async (tx) => {
          return attempt(
            tx,
            `insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
             values ($1, $2, 'house', 'sale', 1, 'Medellín', 'Antioquia')`,
            [t.tenantId, title],
          )
        })
      // asTenant revierte: se insertan dos de forma permanente con app_admin.
      await c.admin`insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
                    values (${t.tenantId}, 'uno', 'house', 'sale', 1, 'Medellín', 'Antioquia'),
                           (${t.tenantId}, 'dos', 'house', 'sale', 1, 'Medellín', 'Antioquia')`
      const third = await ins('tres')
      expect(third.ok).toBe(true)
    } finally {
      const def = original[0]?.def as string
      await c.owner.unsafe(def)
    }
    const [restored] = await c.admin`select public.get_plan_property_limit('premium') as p`
    expect(restored?.p).toBeNull()
  })
})

describe('search_properties_flexible (semántica v1)', () => {
  let t: { tenantId: string; userId: string }
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    t = await freshTenant('busqueda')
    const rows: [
      string,
      string,
      string | null,
      string,
      string,
      string,
      number,
      number | null,
      boolean,
      number,
      string,
    ][] = [
      // key, city, zone, title, address, op, price, rent_price, featured, daysAgo, status
      [
        'poblado',
        'Medellín',
        'El Poblado',
        'Apartamento moderno',
        'Cra 43A',
        'sale',
        500_000_000,
        null,
        false,
        5,
        'active',
      ],
      [
        'envigado',
        'Medellin',
        null,
        'Casa en Envigado',
        'Calle 30',
        'rent',
        3_000_000,
        3_000_000,
        true,
        3,
        'active',
      ],
      [
        'chapinero',
        'Bogotá',
        'Norte',
        'Oficina',
        'Calle 1 Chapinero',
        'sale',
        900_000_000,
        null,
        false,
        1,
        'active',
      ],
      [
        'inactiva',
        'Medellín',
        'El Poblado',
        'Inactiva',
        'x',
        'sale',
        100,
        null,
        true,
        1,
        'inactive',
      ],
      [
        'sin_canon',
        'Medellín',
        'Laureles',
        'Arriendo sin canon',
        'y',
        'rent',
        1,
        null,
        false,
        2,
        'active',
      ],
    ]
    for (const [key, city, zone, title, address, op, price, rent, featured, days, status] of rows) {
      const [r] = await c.admin`
        insert into public.properties (tenant_id, title, property_type, operation_type, price, rent_price, city, state,
                                       zone, address, is_featured, status, bedrooms, created_at)
        values (${t.tenantId}, ${title}, 'apartment', ${op}, ${price}, ${rent}, ${city}, 'X', ${zone}, ${address},
                ${featured}, ${status}, 2, now() - make_interval(days => ${days}))
        returning id`
      ids[key] = r?.id as string
    }
  })

  const search = (args: string, params: unknown[]) =>
    asTenant(c.app, { ...t, role: 'agent' }, async (tx) => {
      const rows = await tx.unsafe(
        `select id from public.search_properties_flexible(${args})`,
        params as never[],
      )
      const byId = new Map(Object.entries(ids).map(([k, v]) => [v, k]))
      return rows.map((r) => byId.get(r.id as string))
    })

  it('ciudad sin tildes ni mayúsculas; solo activas; destacadas primero y luego más recientes', async () => {
    expect(await search('$1, p_city => $2, p_limit => 10', [t.tenantId, 'MEDELLIN'])).toEqual([
      'envigado',
      'sin_canon',
      'poblado',
    ])
  })

  it('zona coincide con zone, title o address', async () => {
    expect(await search('$1, p_zone => $2', [t.tenantId, 'poblado'])).toEqual(['poblado'])
    expect(await search('$1, p_zone => $2', [t.tenantId, 'envigado'])).toEqual(['envigado'])
    expect(await search('$1, p_zone => $2', [t.tenantId, 'chapinero'])).toEqual(['chapinero'])
  })

  it('precio: rent_price si operación es arriendo, price si no', async () => {
    expect(await search('$1, p_price_max => $2, p_limit => 10', [t.tenantId, 4_000_000])).toEqual([
      'envigado',
    ])
    expect(await search('$1, p_price_min => $2, p_limit => 10', [t.tenantId, 600_000_000])).toEqual(
      ['chapinero'],
    )
    expect(await search('$1, p_operation_type => $2, p_limit => 10', [t.tenantId, 'rent'])).toEqual(
      ['envigado', 'sin_canon'],
    )
  })

  it('limit/offset y la variante de conteo coinciden', async () => {
    expect(await search('$1, p_limit => 1, p_offset => 1', [t.tenantId])).toEqual(['chapinero'])
    const total = await asTenant(c.app, { ...t, role: 'agent' }, async (tx) => {
      const [r] = await tx`select public.search_properties_flexible_count(${t.tenantId}) as n`
      return Number(r?.n)
    })
    expect(total).toBe(4)
    expect(await search('$1, p_limit => 100', [t.tenantId])).toHaveLength(total)
  })

  it('RLS: pedir otro tenant desde este contexto no devuelve nada', async () => {
    expect(await search('$1, p_limit => 100', [A().tenantId])).toEqual([])
  })

  it('p_text: cada palabra sin tildes, números como palabra completa, comodines escapados', async () => {
    const byText = (text: string) => search('$1, p_limit => 10, p_text => $2', [t.tenantId, text])
    expect(await byText('casa ENVIGADO')).toEqual(['envigado'])
    expect(await byText('medellin poblado')).toEqual(['poblado']) // la inactiva no sale
    expect(await byText('casa oficina')).toEqual([]) // todas las palabras deben estar
    expect(await byText('43')).toEqual([]) // la dirección no entra en search_text
    expect(await byText('%')).toEqual([])
    expect(await byText('_')).toEqual([])
    const n = await asTenant(c.app, { ...t, role: 'agent' }, async (tx) => {
      const [r] =
        await tx`select public.search_properties_flexible_count(${t.tenantId}, p_text => ${'moderno'}) as n`
      return Number(r?.n)
    })
    expect(n).toBe(1)
  })
})

describe('match_documents', () => {
  it('devuelve fragmentos similares de documentos ready del tenant, en orden y con umbral', async () => {
    const t = await freshTenant('rag')
    const [ready] =
      await c.admin`insert into public.documents (tenant_id, filename, file_url, status)
                                  values (${t.tenantId}, 'a.pdf', '/a.pdf', 'ready') returning id`
    const [processing] =
      await c.admin`insert into public.documents (tenant_id, filename, file_url, status)
                                       values (${t.tenantId}, 'b.pdf', '/b.pdf', 'processing') returning id`
    const chunk = (doc: unknown, content: string, v: string, i: number) =>
      c.admin`insert into public.document_chunks (document_id, tenant_id, content, chunk_index, embedding)
              values (${doc as string}, ${t.tenantId}, ${content}, ${i}, ${v}::vector)`
    await chunk(ready?.id, 'exacto', vec({ 0: 1 }), 0)
    await chunk(ready?.id, 'parecido', vec({ 0: 0.8, 1: 0.6 }), 1)
    await chunk(ready?.id, 'lejano', vec({ 2: 1 }), 2)
    await chunk(processing?.id, 'no-listo', vec({ 0: 1 }), 0)

    const match = (tenantId: string, threshold?: number, count?: number) =>
      asTenant(c.app, { ...t, role: 'agent' }, async (tx) => {
        const params: unknown[] = [vec({ 0: 1 }), tenantId]
        let named = ''
        if (threshold !== undefined) {
          params.push(threshold)
          named += `, match_threshold => $${params.length}`
        }
        if (count !== undefined) {
          params.push(count)
          named += `, match_count => $${params.length}`
        }
        const rows = await tx.unsafe(
          `select content, round(similarity::numeric, 3)::float as s from public.match_documents($1::vector, $2${named})`,
          params as never[],
        )
        return rows.map((r) => [r.content, r.s])
      })
    expect(await match(t.tenantId)).toEqual([
      ['exacto', 1],
      ['parecido', 0.8],
    ])
    expect(await match(t.tenantId, 0.9)).toEqual([['exacto', 1]])
    expect(await match(t.tenantId, 0.5, 1)).toEqual([['exacto', 1]])
    expect(await match(B().tenantId)).toEqual([])
  })
})

describe('escalaciones: deduplicación atómica', () => {
  it('una sola escalación abierta por (tenant, lead, motivo); tras resolver se permite otra', async () => {
    const lead = seed.lead('andina', 'contacted')
    await asTenant(c.app, { ...A(), role: 'agent' }, async (tx) => {
      const first = await attempt(
        tx,
        `insert into public.escalations (tenant_id, lead_id, reason) values ($1, $2, 'dedup') returning id`,
        [A().tenantId, lead],
      )
      expect(first.ok).toBe(true)
      const dup = await attempt(
        tx,
        `insert into public.escalations (tenant_id, lead_id, reason) values ($1, $2, 'dedup')`,
        [A().tenantId, lead],
      )
      expect(dup.ok ? 'ok' : dup.code).toBe('23505')
      if (!dup.ok) expect(dup.message).toContain('idx_escalations_unique_open')
      await tx`update public.escalations set status = 'resolved' where reason = 'dedup'`
      const again = await attempt(
        tx,
        `insert into public.escalations (tenant_id, lead_id, reason) values ($1, $2, 'dedup')`,
        [A().tenantId, lead],
      )
      expect(again.ok).toBe(true)
    })
  })

  it('priority fuera del CHECK se rechaza (v1 tenía default inválido)', async () => {
    await asTenant(c.app, { ...A(), role: 'agent' }, async (tx) => {
      const r = await attempt(
        tx,
        `insert into public.escalations (tenant_id, reason, priority) values ($1, 'x', 'medium')`,
        [A().tenantId],
      )
      expect(r.ok ? 'ok' : r.code).toBe('23514')
    })
  })
})

describe('updated_at automático', () => {
  it('se actualiza en cada UPDATE (también en tablas que v1 no cubría)', async () => {
    for (const table of ['leads', 'documents', 'subscriptions', 'api_keys']) {
      const [before] = await c.admin.unsafe(
        `select id, updated_at from public.${table} where tenant_id = $1 limit 1`,
        [B().tenantId],
      )
      await c.admin.unsafe(`update public.${table} set updated_at = '2000-01-01' where id = $1`, [
        before?.id,
      ])
      const [after] = await c.admin.unsafe(`select updated_at from public.${table} where id = $1`, [
        before?.id,
      ])
      expect((after?.updated_at as Date | undefined)?.getFullYear(), table).toBeGreaterThan(2000)
    }
  })
})
