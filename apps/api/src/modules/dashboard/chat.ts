import type {
  DashboardChatAnswer,
  DashboardChatInput,
  DashboardChatMessage,
} from '@inmobiliaria/contracts'
import { desc, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { runReportQuery } from '../../db/ops/report-query'
import { dashboardChatMessages } from '../../db/schema'
import { auditSystem } from '../../lib/audit'
import type { Scope } from '../../lib/scope'
import { resolveLlmChain } from '../ai-providers/chain'
import { tenantTimezone } from '../appointments/repo'
import { safeTimezone } from '../appointments/rules'
import { callAi, type DashboardAnswerResult, type DashboardSqlResult } from './ai-client'
import { REPORT_SCHEMA_DESCRIPTION } from './schema-description'
import { validateReportSql } from './sql-validator'

/*
 * Chat IA del dashboard (text-to-SQL seguro):
 *  1. IA `POST /dashboard/sql` (pregunta + esquema de la lista blanca) → { sql, explanation }
 *  2. La API valida la consulta (`validateReportSql`) y la ejecuta con `runReportQuery`
 *     (READ ONLY, rol app_report, RLS del tenant, timeout, máx. 100 filas).
 *  3. IA `POST /dashboard/answer` (pregunta + filas) → respuesta breve en español.
 *  4. Se guardan la pregunta y la respuesta en `dashboard_chat_messages` (del usuario).
 * Roles con contactos enmascarados (read_only, SEC-07): la BASE devuelve teléfonos y correos ya
 * enmascarados (tablas sombreadas en `runReportQuery`), así que ni la respuesta ni la IA ven el
 * dato real aunque el SQL use alias, concatenaciones o subconsultas; la ruta enmascara además
 * por valor (`redactContactRow`/`redactContactText`).
 * Ningún dato de otro tenant puede llegar: aunque la IA pida otra tabla o tenant, la validación
 * y la base lo impiden. Todo SQL ejecutado o rechazado queda en `audit_log`.
 */

export type ChatDeps = Pick<AppDeps, 'env' | 'dbs' | 'data' | 'cipher' | 'logger'>

const MAX_ROWS = 100
const ROWS_FOR_AI = 50
const HISTORY_LIMIT = 50

const MSG = {
  noQuery:
    'No pude entender tu pregunta. Intenta preguntar sobre propiedades, leads, citas, escalaciones o conversaciones.',
  rejected: 'No puedo ejecutar ese tipo de consulta por seguridad. Reformula tu pregunta.',
  failed: 'No pude ejecutar la consulta. Intenta reformular tu pregunta.',
  empty: 'No encontré resultados para tu pregunta.',
}

/** Recorta valores largos antes de enviarlos a la IA (contexto acotado). */
function compactRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows
    .slice(0, ROWS_FOR_AI)
    .map((r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v,
        ]),
      ),
    )
}

export async function askDashboard(
  deps: ChatDeps,
  scope: Scope,
  input: DashboardChatInput,
): Promise<DashboardChatAnswer> {
  const tenantId = scope.auth.tenant.id
  const tz = safeTimezone(await scope.db.read((tx) => tenantTimezone(tx, tenantId)))
  const question = input.message
  // la misma cadena de proveedores del panel que usa el asistente de WhatsApp (sin claves
  // en el entorno de la IA). `null` = la IA usa su configuración por variables.
  const llm = await resolveLlmChain(deps)
  const generated = await callAi<DashboardSqlResult>(deps.env, '/dashboard/sql', {
    llm,
    question,
    schema: REPORT_SCHEMA_DESCRIPTION,
    timezone: tz,
    now: new Date().toISOString(),
    tenant_name: scope.auth.tenant.name,
  })

  let response: string
  let query: string | null = null
  let rows: Record<string, unknown>[] = []
  let outcome: 'answered' | 'no_query' | 'rejected' | 'failed' = 'answered'
  let rejectReason: string | null = null

  if (!generated.sql) {
    outcome = 'no_query'
    response = generated.explanation?.trim() || MSG.noQuery
  } else {
    // `leads` siempre va sombreado (sin contactos): nunca nombres calificados.
    const check = validateReportSql(generated.sql, { allowSchemaQualified: false })
    if (!check.ok) {
      outcome = 'rejected'
      rejectReason = check.reason
      scope.log.warn({ reason: check.reason }, 'dashboard-chat: SQL rechazado')
      response = MSG.rejected
    } else {
      try {
        rows = await runReportQuery(
          deps.dbs.app,
          { tenantId, userId: scope.auth.userId, role: scope.auth.role },
          check.sql,
          { timeoutMs: 5000, maxRows: MAX_ROWS },
        )
        query = check.sql
      } catch (err) {
        outcome = 'failed'
        scope.log.warn({ err }, 'dashboard-chat: la consulta falló')
      }
      if (outcome === 'failed') {
        response = MSG.failed
      } else {
        const answer = await callAi<DashboardAnswerResult>(deps.env, '/dashboard/answer', {
          llm,
          question,
          sql: check.sql,
          columns: rows[0] ? Object.keys(rows[0]) : [],
          rows: compactRows(rows),
          row_count: rows.length,
          timezone: tz,
        })
        response = answer.answer?.trim() || (rows.length ? MSG.failed : MSG.empty)
      }
    }
  }

  // Historial (propio del usuario; RLS lo permite también a read_only) + auditoría de sistema.
  // Marcas de tiempo explícitas: `now()` es igual en toda la transacción y el orden se perdería.
  const askedAt = new Date()
  await scope.db.run(async (tx) => {
    await tx.insert(dashboardChatMessages).values([
      { tenantId, userId: scope.auth.userId, role: 'user', content: question, createdAt: askedAt },
      {
        tenantId,
        userId: scope.auth.userId,
        role: 'assistant',
        content: response,
        sqlQuery: query,
        createdAt: new Date(askedAt.getTime() + 1),
      },
    ])
  })
  await deps.data.withSystem((tx) =>
    auditSystem(tx, {
      tenantId,
      actorUserId: scope.auth.userId,
      actorType: 'user',
      action: 'dashboard.chat_query',
      entity: 'dashboard_chat',
      diff: {
        outcome,
        sql: (query ?? generated.sql)?.slice(0, 2000) ?? null,
        rows: rows.length,
        reason: rejectReason,
      },
      ip: scope.clientIp,
    }),
  )
  return {
    response,
    query,
    columns: rows[0] ? Object.keys(rows[0]) : [],
    rows: rows.slice(0, MAX_ROWS),
  }
}

export async function chatHistory(scope: Scope): Promise<{ messages: DashboardChatMessage[] }> {
  const rows = await scope.db.read((tx) =>
    tx
      .select()
      .from(dashboardChatMessages)
      .where(eq(dashboardChatMessages.userId, scope.auth.userId))
      .orderBy(desc(dashboardChatMessages.createdAt), desc(dashboardChatMessages.id))
      .limit(HISTORY_LIMIT),
  )
  // Los 50 más recientes, en orden cronológico (la pregunta antes que su respuesta).
  const ordered = rows.reverse()
  return {
    messages: ordered.map((m) => ({
      id: m.id,
      role: m.role as 'user' | 'assistant',
      content: m.content,
      sqlQuery: m.sqlQuery,
      createdAt: m.createdAt.toISOString(),
    })),
  }
}

export async function clearHistory(deps: ChatDeps, scope: Scope): Promise<{ deleted: number }> {
  const deleted = await scope.db.run(async (tx) => {
    const rows = await tx
      .delete(dashboardChatMessages)
      .where(eq(dashboardChatMessages.userId, scope.auth.userId))
      .returning({ id: dashboardChatMessages.id })
    return rows.length
  })
  await deps.data.withSystem((tx) =>
    auditSystem(tx, {
      tenantId: scope.auth.tenant.id,
      actorUserId: scope.auth.userId,
      actorType: 'user',
      action: 'dashboard.chat_history_deleted',
      entity: 'dashboard_chat',
      diff: { deleted },
      ip: scope.clientIp,
    }),
  )
  return { deleted }
}
