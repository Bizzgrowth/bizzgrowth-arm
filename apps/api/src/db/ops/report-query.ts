import { type FieldRule, fieldRulesFor, REDACTION_CHAR } from '@inmobiliaria/contracts'
import { getTableColumns, getTableName, sql, type Table } from 'drizzle-orm'
import type { Db } from '../client'
import {
  appointments,
  conversations,
  escalations,
  leadPropertyViews,
  leads,
  messages,
  ownerAvailability,
  owners,
  properties,
  users,
} from '../schema'
import { type TenantContext, withTenant } from '../tenant'

/**
 * Ejecuta una consulta SELECT generada por el chat IA del dashboard (text-to-SQL) con
 * defensa en profundidad (reemplaza `execute_dashboard_query` de v1; la versión de un
 * solo argumento, SECURITY DEFINER, NO se porta):
 *  - transacción READ ONLY como app_user con el contexto del tenant,
 *  - `SET LOCAL ROLE app_report`: solo SELECT sobre la lista blanca de tablas/columnas,
 *    sin acceso a secretos (api_keys, whatsapp_channels, integration_settings, auth.*),
 *    con RLS por tenant y sin poder llamar a set_config (no puede cambiar de tenant),
 *  - `statement_timeout` y tope de filas,
 *  - una sola sentencia: la consulta va con un parámetro enlazado => protocolo extendido,
 *    que rechaza varias sentencias,
 *  - contactos ENMASCARADOS EN LA BASE para los roles con reglas de campos (read_only; SEC-07):
 *    ver `maskedRelations`.
 * La API debe validar además la consulta (solo SELECT/WITH, sin comentarios, etc.).
 */
export interface ReportQueryOptions {
  /** Milisegundos (por defecto 5000, máx. 30000). */
  timeoutMs?: number
  /** Filas máximas devueltas (por defecto 100, máx. 1000). */
  maxRows?: number
}

export class ReportQueryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReportQueryError'
  }
}

/** Tablas que lee el rol app_report (misma lista que `REPORT_TABLES` del validador). */
const REPORT_RELATIONS: readonly Table[] = [
  properties,
  leads,
  conversations,
  messages,
  owners,
  ownerAvailability,
  leadPropertyViews,
  escalations,
  users,
  appointments,
]

/** Columnas sin GRANT para app_report (0003_security.sql): nunca se listan. */
const NOT_GRANTED: Readonly<Record<string, readonly string[]>> = {
  appointments: ['approval_token'],
}

/**
 * filas que el reporte nunca ve, para TODOS los roles (la tabla se sombrea siempre): los
 * CONTACTOS que aún no responden no son leads (no cuentan en conteos, embudo ni conversión).
 */
const ROW_FILTER: Readonly<Record<string, string>> = {
  leads: 'lead_since is not null',
}

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`
const MASK6 = REDACTION_CHAR.repeat(6)
const MASK4 = REDACTION_CHAR.repeat(4)
const MASK3 = REDACTION_CHAR.repeat(3)

/**
 * Expresión SQL equivalente a la regla de `FIELD_POLICY` (mismo resultado que `maskPhone` /
 * `maskEmail` de contracts, para que la UI lo reconozca como enmascarado).
 */
function maskExpression(rule: FieldRule, col: string, sqlType: string): string {
  const c = quoteIdent(col)
  const digits = `regexp_replace(${c}, '[^0-9]', '', 'g')`
  switch (rule) {
    case 'mask_phone':
      return `case when ${c} is null or ${c} = '' then ${c}
        when length(${digits}) < 4 then '${MASK4}'
        else (case when left(btrim(${c}), 1) = '+' then '+' || left(${digits}, 2) else '' end)
          || '${MASK6}' || right(${digits}, 2) end`
    case 'mask_email':
      return `case when ${c} is null or ${c} = '' then ${c}
        else coalesce(nullif(left(btrim(${c}), 1), ''), '${REDACTION_CHAR}') || '${MASK3}@${MASK3}' end`
    case 'null':
      return `null::${sqlType}`
    case 'empty_string':
      return `case when ${c} is null then null else ''::${sqlType} end`
    case 'empty_list':
      return sqlType === 'jsonb' || sqlType === 'json'
        ? `case when ${c} is null then null else '[]'::${sqlType} end`
        : `case when ${c} is null then null else '{}'::${sqlType} end`
  }
}

/**
 * SEC-07: para un rol con reglas de campos, cada tabla del reporte que tiene columnas de
 * contacto se SOMBREA (y `leads` siempre, sin los contactos que aún no responden, ROW_FILTER) con un CTE del mismo nombre que devuelve esas columnas ya enmascaradas
 * (`leads AS NOT MATERIALIZED (SELECT …, <máscara>(phone) AS phone, … FROM public.leads)`).
 * La consulta del usuario se ejecuta DENTRO de ese WITH, así que `FROM leads` resuelve al CTE:
 * alias (`phone AS tel`), concatenaciones, subconsultas, `row_to_json(l)`, funciones de texto…
 * solo ven el valor enmascarado. La única forma de llegar a la tabla real es calificarla
 * (`public.leads`), y eso se rechaza para estos roles (`assertNoQualifiedNames`).
 * Las reglas son las de `FIELD_POLICY` (mismas claves que las propiedades de Drizzle): un campo
 * de contacto nuevo en contracts queda cubierto aquí sin tocar nada.
 */
export function maskedRelations(rules: Readonly<Record<string, FieldRule>>): string | null {
  const ctes: string[] = []
  for (const table of REPORT_RELATIONS) {
    const name = getTableName(table)
    const skip = NOT_GRANTED[name] ?? []
    const cols = Object.entries(getTableColumns(table)).filter(([, c]) => !skip.includes(c.name))
    const filter = ROW_FILTER[name]
    if (!cols.some(([key]) => rules[key]) && !filter) continue
    const list = cols.map(([key, c]) => {
      const rule = rules[key]
      return rule
        ? `${maskExpression(rule, c.name, c.getSQLType())} as ${quoteIdent(c.name)}`
        : quoteIdent(c.name)
    })
    ctes.push(
      `${quoteIdent(name)} as not materialized (select ${list.join(', ')} from public.${quoteIdent(name)}${filter ? ` where ${filter}` : ''})`,
    )
  }
  return ctes.length ? `with ${ctes.join(',\n')}` : null
}

/**
 * Con tablas sombreadas, un nombre calificado (`public.leads`, `"public"."leads"`) saltaría la
 * máscara: se rechaza (falla cerrado aunque aparezca dentro de una cadena).
 */
export function assertNoQualifiedNames(query: string): void {
  if (/(?:\bpublic|"public")\s*\./i.test(query)) {
    throw new ReportQueryError('Nombres calificados con esquema no permitidos')
  }
}

export async function runReportQuery(
  appDb: Db,
  ctx: TenantContext,
  query: string,
  options: ReportQueryOptions = {},
): Promise<Record<string, unknown>[]> {
  const timeoutMs = Math.min(Math.max(Math.trunc(options.timeoutMs ?? 5000), 100), 30_000)
  const maxRows = Math.min(Math.max(Math.trunc(options.maxRows ?? 100), 1), 1000)
  const body = query.trim().replace(/;+\s*$/, '')
  if (!/^(select|with)\b/i.test(body)) {
    throw new ReportQueryError('Solo se permiten consultas SELECT')
  }
  // Siempre hay sombra (`leads` sin contactos; SEC-07: contactos enmascarados por rol):
  // un nombre calificado (`public.leads`) la saltaría, así que se rechaza para todos.
  const shadow = maskedRelations(fieldRulesFor(ctx.role, 'dashboard') ?? {})
  if (shadow) assertNoQualifiedNames(body)

  return withTenant(
    appDb,
    ctx,
    async (tx) => {
      await tx.execute(sql`set local role app_report`)
      await tx.execute(sql.raw(`set local statement_timeout = ${timeoutMs}`))
      const inner = shadow
        ? sql`${sql.raw(shadow)} select * from (${sql.raw(body)}) as q limit ${maxRows}`
        : sql`select * from (${sql.raw(body)}) as q limit ${maxRows}`
      const rows = await tx.execute<{ rows: Record<string, unknown>[] }>(
        // json (no jsonb): conserva el orden de las columnas del SELECT. `r.*` = la fila
        // entera aunque la consulta tenga una columna llamada `r` (`row_to_json(r)` la tomaría).
        sql`select coalesce(json_agg(row_to_json(r.*)), '[]'::json) as rows from (${inner}) as r`,
      )
      return rows[0]?.rows ?? []
    },
    { readOnly: true },
  )
}
