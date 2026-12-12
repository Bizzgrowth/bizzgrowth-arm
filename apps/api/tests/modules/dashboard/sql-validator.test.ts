import { describe, expect, it } from 'vitest'
import { validateReportSql } from '../../../src/modules/dashboard/sql-validator'

const ok = (sql: string) => {
  const r = validateReportSql(sql)
  if (!r.ok) throw new Error(`rechazada: ${r.reason} — ${sql}`)
  return r.sql
}
const reason = (sql: string) => {
  const r = validateReportSql(sql)
  return r.ok ? null : r.reason
}

describe('validateReportSql: acepta consultas de reporte', () => {
  it.each([
    "SELECT count(*) AS total FROM leads WHERE status = 'new'",
    'select status, count(*) from leads group by status order by 2 desc limit 10;',
    `SELECT a.scheduled_at AT TIME ZONE 'America/Bogota' AS hora, l.name, p.title
       FROM appointments a
       LEFT JOIN leads l ON l.id = a.lead_id
       LEFT JOIN properties p ON p.id = a.property_id
      WHERE a.scheduled_at >= date_trunc('week', CURRENT_DATE) AND a.status <> 'cancelled'
      ORDER BY a.scheduled_at LIMIT 100`,
    'SELECT extract(year FROM created_at) AS anio, count(*) FROM public.properties GROUP BY 1',
    'SELECT p.city, avg(p.price) FROM properties p, owners o WHERE p.owner_id = o.id GROUP BY p.city',
    `WITH semana AS (SELECT * FROM leads WHERE created_at > now() - interval '7 days')
     SELECT source, count(*) FROM semana GROUP BY source`,
    "SELECT name FROM leads WHERE name ILIKE '%delete%' OR notes = 'it''s; drop table x'",
    "SELECT count(DISTINCT conversation_id) FROM messages m WHERE m.role = 'user'",
    'SELECT x.n FROM (SELECT count(*) AS n FROM escalations) x',
    "SELECT d::date, count(l.id) FROM generate_series(now() - interval '6 days', now(), interval '1 day') d LEFT JOIN leads l ON l.created_at::date = d::date GROUP BY 1",
    'SELECT * FROM leads WHERE email IS DISTINCT FROM phone',
    'SELECT "status", count(*) FROM "leads" GROUP BY 1',
    'SELECT title FROM properties UNION SELECT name FROM owners',
  ])('%s', (sql) => {
    expect(ok(sql)).toBe(
      sql
        .trim()
        .replace(/;+\s*$/, '')
        .trim(),
    )
  })
})

describe('validateReportSql: rechaza', () => {
  it.each([
    ['DELETE FROM leads', 'Solo se permiten consultas SELECT'],
    ["UPDATE leads SET status = 'won'", 'Solo se permiten consultas SELECT'],
    ['SELECT 1; DROP TABLE leads', 'Solo se permite una sentencia'],
    ['SELECT * FROM leads; SELECT * FROM users', 'Solo se permite una sentencia'],
    ['SELECT * FROM leads -- comentario', 'Los comentarios SQL no están permitidos'],
    ['SELECT * FROM leads /* x */', 'Los comentarios SQL no están permitidos'],
    ['SELECT * FROM api_keys', 'Tabla no permitida: api_keys'],
    ['SELECT * FROM whatsapp_channels', 'Tabla no permitida: whatsapp_channels'],
    ['SELECT * FROM leads JOIN tenants t ON true', 'Tabla no permitida: tenants'],
    ['SELECT * FROM leads l, integration_settings s', 'Tabla no permitida: integration_settings'],
    ['SELECT * FROM auth.user', 'Esquema no permitido: auth'],
    ['SELECT * FROM information_schema.tables', 'Palabra no permitida: INFORMATION_SCHEMA'],
    ['SELECT pg_sleep(10) FROM leads', 'Función u objeto de sistema no permitido: pg_sleep'],
    ['SELECT * FROM pg_catalog.pg_user', 'Función u objeto de sistema no permitido: pg_catalog'],
    [
      "SELECT set_config('app.tenant_id', 'x', true) FROM leads",
      'Palabra no permitida: SET_CONFIG',
    ],
    ["SELECT current_setting('app.tenant_id') FROM leads", 'Palabra no permitida: CURRENT_SETTING'],
    ['SELECT * INTO copia FROM leads', 'Palabra no permitida: INTO'],
    ['SELECT * FROM leads FOR UPDATE', 'Palabra no permitida: UPDATE'],
    ['SELECT * FROM leads FOR SHARE', 'Bloqueos de filas no permitidos'],
    [
      "SELECT * FROM leads WHERE name = E'\\x27'",
      "Cadenas especiales (E'', U&'', B'') no permitidas",
    ],
    ['SELECT * FROM leads WHERE name = \\x', 'Caracteres de escape no permitidos'],
    ['SELECT $$texto$$ FROM leads', 'Parámetros y cadenas con $ no están permitidos'],
    ["SELECT * FROM leads WHERE name = 'abierta", 'Cadena sin cerrar'],
    ['WITH RECURSIVE r AS (SELECT 1) SELECT * FROM r', 'Palabra no permitida: RECURSIVE'],
    ['WITH x AS (DELETE FROM leads RETURNING *) SELECT * FROM x', 'Palabra no permitida: DELETE'],
    ['SELECT now()', 'La consulta debe usar al menos una tabla permitida'],
    ['SELECT * FROM dblink_exec(1)', 'Función u objeto de sistema no permitido: dblink_exec'],
    ['SELECT * FROM lo_import(1)', 'Función u objeto de sistema no permitido: lo_import'],
    ['TABLE leads', 'Solo se permiten consultas SELECT'],
    ['SELECT * FROM leads UNION TABLE users', 'Palabra no permitida: TABLE'],
    [
      "SELECT query_to_xml('select 1', true, true, '') FROM leads",
      'Palabra no permitida: QUERY_TO_XML',
    ],
    ['', 'Consulta vacía'],
  ])('%s', (sql, expected) => {
    expect(reason(sql)).toBe(expected)
  })

  it('rechaza consultas demasiado largas', () => {
    expect(reason(`SELECT * FROM leads WHERE name = '${'x'.repeat(6000)}'`)).toBe(
      'Consulta demasiado larga',
    )
  })
})

describe('validateReportSql: roles con contactos enmascarados (SEC-07)', () => {
  const masked = (sql: string) => validateReportSql(sql, { allowSchemaQualified: false })

  it.each([
    'SELECT phone FROM public.leads',
    'SELECT phone FROM "public"."leads"',
    'SELECT l.phone FROM leads l JOIN public.owners o ON o.id = l.id',
    'SELECT (SELECT email FROM public.users LIMIT 1) AS e FROM leads',
    'SELECT public.leads.phone FROM leads',
  ])('rechaza nombres calificados: %s', (sql) => {
    expect(masked(sql)).toEqual({
      ok: false,
      reason: 'Nombres calificados con esquema no permitidos',
    })
  })

  it('el resto de consultas siguen valiendo; sin la opción, `public.` está permitido', () => {
    expect(masked("SELECT name, phone AS tel FROM leads l WHERE l.status = 'new'").ok).toBe(true)
    expect(validateReportSql('SELECT phone FROM public.leads').ok).toBe(true)
  })
})
