import {
  COPILOT_MAX_MEMBERS,
  type CopilotConfig,
  type CopilotMember,
  type CopilotMemberStatus,
  type CopilotMemberUpdate,
  type copilotMemberInputSchema,
  type copilotMemberUpdateSchema,
  type Deleted,
} from '@inmobiliaria/contracts'
import { and, arrayContains, asc, count, desc, eq, gte, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Tx } from '../../db/client'
import {
  aiAlertTargets,
  copilotMembers,
  copilotMessages,
  monitorProcessLogs,
  users,
  whatsappChannels,
} from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { cutOff } from './switch'

/*
 * PERSONAS AUTORIZADAS del copiloto (Configuración › Notificaciones, solo el admin; RLS de la
 * sesión: una persona de otra inmobiliaria es el mismo 404 que una que no existe). Nada en código:
 * el pipeline lee esta lista en cada mensaje. apagar a una persona (`status = excluded`)
 * cancela sus propuestas pendientes e invalida sus códigos en la MISMA transacción (switch.ts).
 */

type Row = typeof copilotMembers.$inferSelect
type Input = z.output<typeof copilotMemberInputSchema>
type Update = z.output<typeof copilotMemberUpdateSchema>

export const toMember = (r: Row): CopilotMember => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  lid: r.lid,
  status: r.status as CopilotMemberStatus,
  canQuery: r.canQuery,
  canEdit: r.canEdit,
  canImages: r.canImages,
  canAnalyze: r.canAnalyze,
  userId: r.userId,
  lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
})

/** Celular enmascarado para la auditoría (nunca el número entero). */
export const hint = (v: string | null) => (v ? `${v.slice(0, 4)}•••${v.slice(-3)}` : null)

const isUnique = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505'

function duplicate(): never {
  throw errors.conflict('Ese celular o identificador ya está en la lista')
}

async function assertTeamUser(tx: Tx, userId: string | null | undefined) {
  if (!userId) return
  // (auditoría M1): solo un usuario ACTIVO del equipo (uno desactivado = el mismo 404).
  const [u] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isActive, true)))
  if (!u) throw errors.notFound('Usuario')
}

export async function getCopilotConfig(scope: Scope, now: Date): Promise<CopilotConfig> {
  return scope.db.read(async (tx) => {
    const rows = await tx.select().from(copilotMembers).orderBy(asc(copilotMembers.name))
    const since = new Date(now.getTime() - 7 * 86_400_000)
    // Intentos de quien no está autorizado (sin el texto: nunca se guarda).
    const unknown = await tx
      .select({
        phone: copilotMessages.senderPhone,
        lid: copilotMessages.senderLid,
        name: sql<string | null>`max(${copilotMessages.senderName})`,
        lastAt: sql<Date>`max(${copilotMessages.createdAt})`,
        attempts: count(),
      })
      .from(copilotMessages)
      .where(
        and(eq(copilotMessages.reason, 'unknown_sender'), gte(copilotMessages.createdAt, since)),
      )
      .groupBy(copilotMessages.senderPhone, copilotMessages.senderLid)
      .orderBy(desc(sql`max(${copilotMessages.createdAt})`))
      .limit(20)
    const known = new Set(rows.flatMap((r) => [r.phone, r.lid].filter(Boolean)))
    const active = await tx
      .select({ userId: users.id, name: users.fullName, phone: users.phone, role: users.role })
      .from(users)
      .where(eq(users.isActive, true))
      .orderBy(asc(users.fullName))
    const team = active.filter((u) => u.phone)
    const linked = new Set(rows.map((r) => r.userId).filter(Boolean))
    const [targets] = await tx
      .select({ n: count() })
      .from(aiAlertTargets)
      .where(
        and(eq(aiAlertTargets.enabled, true), arrayContains(aiAlertTargets.topics, ['copilot'])),
      )
    return {
      members: rows.map(toMember),
      unknownSenders: unknown
        .filter((u) => !(u.phone && known.has(u.phone)) && !(u.lid && known.has(u.lid)))
        .map((u) => ({
          name: u.name,
          phone: u.phone,
          lid: u.lid,
          lastAt: new Date(u.lastAt).toISOString(),
          attempts: Number(u.attempts),
        })),
      teamCandidates: team
        .filter((u) => u.phone && !linked.has(u.userId) && !known.has(u.phone))
        .map((u) => ({ userId: u.userId, name: u.name, phone: u.phone as string })),
      team: active.map((u) => ({ userId: u.userId, name: u.name, role: u.role })),
      hasTargets: (targets?.n ?? 0) > 0,
      lineIssues: await lineIssues(tx, since),
    }
  })
}

/**
 * (punto 10): grupos donde el copiloto no pudo identificar la línea (`self_lid_unresolved`
 * en el monitor) mientras la línea siga sin LID: el admin lo ve en la sección Copiloto.
 */
async function lineIssues(tx: Tx, since: Date): Promise<CopilotConfig['lineIssues']> {
  const missing = new Set(
    (
      await tx
        .select({ id: whatsappChannels.id, lid: whatsappChannels.selfLid })
        .from(whatsappChannels)
    )
      .filter((c) => !c.lid)
      .map((c) => c.id),
  )
  if (!missing.size) return []
  const rows = await tx
    .select({ details: monitorProcessLogs.details, at: monitorProcessLogs.loggedAt })
    .from(monitorProcessLogs)
    .where(
      and(
        eq(monitorProcessLogs.step, 'copilot_error'),
        gte(monitorProcessLogs.loggedAt, since),
        sql`${monitorProcessLogs.details} ->> 'code' = 'self_lid_unresolved'`,
      ),
    )
    .orderBy(desc(monitorProcessLogs.loggedAt))
    .limit(20)
  const seen = new Set<string>()
  return rows.flatMap((r) => {
    const d = (r.details ?? {}) as {
      group?: string
      groupLabel?: string | null
      channelId?: string
    }
    const group = d.groupLabel || d.group || 'del copiloto'
    if (!d.channelId || !missing.has(d.channelId) || seen.has(group)) return []
    seen.add(group)
    return [
      {
        group,
        message: `No pude identificar la línea en el grupo «${group}»: escribe cualquier mensaje desde el celular de la línea en ese grupo.`,
        at: r.at.toISOString(),
      },
    ]
  })
}

export async function createMember(scope: Scope, input: Input): Promise<CopilotMember> {
  try {
    return await scope.db.run(async (tx) => {
      const [n] = await tx.select({ n: count() }).from(copilotMembers)
      if ((n?.n ?? 0) >= COPILOT_MAX_MEMBERS) {
        throw errors.conflict(`Máximo ${COPILOT_MAX_MEMBERS} personas`)
      }
      await assertTeamUser(tx, input.userId)
      const [row] = await tx
        .insert(copilotMembers)
        .values({
          tenantId: scope.auth.tenant.id,
          name: input.name,
          phone: input.phone,
          // (auditoría M8): el LID de un «intento» NO se copia al autorizar (su nombre en
          // WhatsApp no está verificado): la persona queda «Falta conectar» hasta canjear un
          // código desde ese WhatsApp. El LID solo llega con el código o al escribir con su celular.
          lid: null,
          status: input.status,
          canQuery: input.canQuery || input.canEdit,
          canEdit: input.canEdit,
          // permisos propios de imágenes (apagados por defecto).
          canImages: input.canImages,
          canAnalyze: input.canAnalyze,
          userId: input.userId ?? null,
          createdBy: scope.auth.userId,
          updatedBy: scope.auth.userId,
        })
        .returning()
      if (!row) throw new Error('no se creó la persona')
      await audit(tx, scope, {
        action: 'copilot_member.created',
        entity: 'copilot_member',
        entityId: row.id,
        diff: {
          name: row.name,
          phone: hint(row.phone),
          status: row.status,
          canEdit: row.canEdit,
          canImages: row.canImages,
          canAnalyze: row.canAnalyze,
        },
      })
      return toMember(row)
    })
  } catch (err) {
    if (isUnique(err)) duplicate()
    throw err
  }
}

export async function updateMember(
  scope: Scope,
  id: string,
  patch: Update,
): Promise<CopilotMember> {
  try {
    return await scope.db.run(async (tx) => {
      const [before] = await tx.select().from(copilotMembers).where(eq(copilotMembers.id, id))
      if (!before) throw errors.notFound('Persona')
      const phone = patch.phone === undefined ? before.phone : patch.phone
      const lid = patch.lid === undefined ? before.lid : patch.lid
      // Sin celular ni LID solo queda una persona «desconectada» (switch.ts), no por edición.
      if ((patch.phone !== undefined || patch.lid !== undefined) && !phone && !lid) {
        throw errors.validation('Datos inválidos', [
          { path: ['phone'], message: 'Escribe el celular de la persona', code: 'custom' },
        ])
      }
      const canEdit = patch.canEdit ?? before.canEdit
      if (patch.userId) await assertTeamUser(tx, patch.userId)
      const [row] = await tx
        .update(copilotMembers)
        .set({
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          phone,
          lid,
          // el celular que escribe el admin ya no es «aprendido».
          ...(patch.phone !== undefined ? { phoneLearned: false } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          canEdit,
          // «Consultar y hacer cambios» incluye consultar.
          canQuery: canEdit || (patch.canQuery ?? before.canQuery),
          ...(patch.canImages !== undefined ? { canImages: patch.canImages } : {}),
          ...(patch.canAnalyze !== undefined ? { canAnalyze: patch.canAnalyze } : {}),
          ...(patch.userId !== undefined ? { userId: patch.userId } : {}),
          updatedBy: scope.auth.userId,
        })
        .where(eq(copilotMembers.id, id))
        .returning()
      if (!row) throw errors.notFound('Persona')
      // Apagada: efecto inmediato (sus propuestas pendientes y códigos dejan de servir).
      if (row.status !== 'authorized' && before.status === 'authorized') {
        await cutOff(tx, scope.auth.tenant.id, row.id, new Date())
      }
      await audit(tx, scope, {
        action: 'copilot_member.updated',
        entity: 'copilot_member',
        entityId: id,
        diff: describePatch(patch, before),
      })
      return toMember(row)
    })
  } catch (err) {
    if (isUnique(err)) duplicate()
    throw err
  }
}

function describePatch(patch: CopilotMemberUpdate, before: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (patch.name !== undefined) out.name = { from: before.name, to: patch.name }
  if (patch.phone !== undefined)
    out.phone = { from: hint(before.phone), to: hint(patch.phone ?? null) }
  // (auditoría B2): el cambio de identidad (LID) también queda, enmascarado.
  if (patch.lid !== undefined) out.lid = { from: hint(before.lid), to: hint(patch.lid ?? null) }
  if (patch.status !== undefined) out.status = { from: before.status, to: patch.status }
  if (patch.canEdit !== undefined) out.canEdit = { from: before.canEdit, to: patch.canEdit }
  if (patch.canQuery !== undefined) out.canQuery = { from: before.canQuery, to: patch.canQuery }
  // el cambio de los permisos de imágenes queda en la auditoría.
  if (patch.canImages !== undefined) out.canImages = { from: before.canImages, to: patch.canImages }
  if (patch.canAnalyze !== undefined)
    out.canAnalyze = { from: before.canAnalyze, to: patch.canAnalyze }
  if (patch.userId !== undefined) out.userId = { from: before.userId, to: patch.userId }
  return out
}

export async function deleteMember(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const [row] = await tx.delete(copilotMembers).where(eq(copilotMembers.id, id)).returning()
    if (!row) throw errors.notFound('Persona')
    await audit(tx, scope, {
      action: 'copilot_member.deleted',
      entity: 'copilot_member',
      entityId: id,
      diff: { name: row.name, phone: hint(row.phone) },
    })
    return { id, deleted: true as const }
  })
}
