import {
  APPOINTMENT_UNSEEN_LIMIT,
  type AppointmentChangeKind,
  type AppointmentChangeSource,
  type AppointmentSeenInput,
  type AppointmentSeenResult,
  type AppointmentUnseen,
} from '@inmobiliaria/contracts'
import { and, count, desc, eq, gt, isNotNull, max, ne, or, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { appointmentSeen, appointments, users } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/*
 * Citas «nuevas» de cada persona (contador de «Citas» en el menú lateral).
 * Nueva = el último cambio que avisa (creada, reprogramada o cancelada; lo anota el trigger de
 * 0361) es posterior a su marca «visto hasta» y NO lo hizo ella misma desde el panel. Sin marca,
 * cuenta desde que existe su cuenta. Todo corre con la RLS del usuario: solo cuenta las citas de
 * su inmobiliaria que su rol puede ver (la misma consulta que el listado) y solo lee/escribe su
 * propia marca. Las API keys no tienen marca: sin usuario de sesión → el mismo 404.
 */

function sessionUser(scope: Scope): string {
  if (scope.auth.apiKey) throw errors.notFound('Recurso')
  return scope.auth.userId
}

/** Desde cuándo cuentan las nuevas: la marca personal o, sin ella, el alta de la cuenta. */
async function baseline(tx: Tx, userId: string): Promise<Date> {
  const [mark] = await tx
    .select({ at: appointmentSeen.seenAt })
    .from(appointmentSeen)
    .where(eq(appointmentSeen.userId, userId))
  if (mark) return mark.at
  const [me] = await tx.select({ at: users.createdAt }).from(users).where(eq(users.id, userId))
  return me?.at ?? new Date()
}

function unseenWhere(userId: string, since: Date): SQL | undefined {
  return and(
    isNotNull(appointments.lastChangeAt),
    gt(appointments.lastChangeAt, since),
    // Lo propio no cuenta: solo lo que hizo ESTA persona desde el panel.
    or(
      ne(appointments.lastChangeSource, 'staff'),
      sql`${appointments.lastChangeUserId} IS DISTINCT FROM ${userId}`,
    ),
  )
}

export async function unseenAppointments(scope: Scope): Promise<AppointmentUnseen> {
  const userId = sessionUser(scope)
  return scope.db.read(async (tx) => {
    const where = unseenWhere(userId, await baseline(tx, userId))
    const [totals, rows] = await Promise.all([
      tx
        .select({ n: count(), latest: max(appointments.lastChangeAt) })
        .from(appointments)
        .where(where),
      tx
        .select({
          id: appointments.id,
          at: appointments.lastChangeAt,
          kind: appointments.lastChangeKind,
          source: appointments.lastChangeSource,
          actorId: users.id,
          actorName: users.fullName,
        })
        .from(appointments)
        .leftJoin(users, eq(users.id, appointments.lastChangeUserId))
        .where(where)
        .orderBy(desc(appointments.lastChangeAt), desc(appointments.id))
        .limit(APPOINTMENT_UNSEEN_LIMIT),
    ])
    const latest = totals[0]?.latest
    return {
      count: totals[0]?.n ?? 0,
      latestAt: latest ? new Date(latest).toISOString() : null,
      items: rows.map((r) => {
        const source = (r.source ?? 'system') as AppointmentChangeSource
        return {
          id: r.id,
          kind: (r.kind ?? 'created') as AppointmentChangeKind,
          source,
          // El nombre solo cuando lo hizo una persona (o la clave que creó).
          actor:
            (source === 'staff' || source === 'api') && r.actorId
              ? { id: r.actorId, fullName: r.actorName ?? '' }
              : null,
          at: (r.at ?? new Date()).toISOString(),
        }
      }),
    }
  })
}

/** Adelanta la marca «visto hasta» (nunca más allá de ahora ni hacia atrás). */
export async function markAppointmentsSeen(
  scope: Scope,
  input: AppointmentSeenInput,
): Promise<AppointmentSeenResult> {
  const userId = sessionUser(scope)
  const upTo = new Date(Math.min(Date.parse(input.upTo), Date.now()))
  const [row] = await scope.db.run((tx) =>
    tx
      .insert(appointmentSeen)
      .values({ userId, tenantId: scope.auth.tenant.id, seenAt: upTo })
      .onConflictDoUpdate({
        target: appointmentSeen.userId,
        set: { seenAt: sql`greatest(${appointmentSeen.seenAt}, excluded.seen_at)` },
      })
      .returning({ seenAt: appointmentSeen.seenAt }),
  )
  return { seenAt: (row?.seenAt ?? upTo).toISOString() }
}
