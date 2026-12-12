import {
  INBOX_SETTINGS_DEFAULTS,
  type InboxSettings,
  type InboxSettingsPatch,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { inboxSettings } from '../../db/schema'
import { audit } from '../../lib/audit'
import type { Scope } from '../../lib/scope'

/*
 * Límites del anti-spam de la bandeja, editables por el admin (Configuración › Bandeja).
 * Sin fila = valores por defecto (`INBOX_SETTINGS_DEFAULTS`). Los usan la respuesta humana
 * (`reply.ts`), la reapertura (`proactive-guard.ts`) y el chat nuevo (`new-chat.ts`).
 */

export type InboxLimits = Omit<InboxSettings, 'updatedAt'>

export async function inboxLimits(tx: Tx, tenantId: string): Promise<InboxLimits> {
  const [row] = await tx
    .select()
    .from(inboxSettings)
    .where(eq(inboxSettings.tenantId, tenantId))
    .limit(1)
  return row
    ? {
        proactiveMaxPer24h: row.proactiveMaxPer24h,
        newChatsPerDay: row.newChatsPerDay,
        unansweredMax: row.unansweredMax,
      }
    : { ...INBOX_SETTINGS_DEFAULTS }
}

export function getInboxSettings(scope: Scope): Promise<InboxSettings> {
  return scope.db.read(async (tx) => {
    const [row] = await tx
      .select({ updatedAt: inboxSettings.updatedAt })
      .from(inboxSettings)
      .where(eq(inboxSettings.tenantId, scope.auth.tenant.id))
    const limits = await inboxLimits(tx, scope.auth.tenant.id)
    return { ...limits, updatedAt: row?.updatedAt.toISOString() ?? null }
  })
}

export function updateInboxSettings(
  scope: Scope,
  patch: InboxSettingsPatch,
): Promise<InboxSettings> {
  const tenantId = scope.auth.tenant.id
  return scope.db.run(async (tx) => {
    const before = await inboxLimits(tx, tenantId)
    const next = { ...before, ...patch }
    const [row] = await tx
      .insert(inboxSettings)
      .values({ tenantId, ...next, updatedBy: scope.auth.userId })
      .onConflictDoUpdate({
        target: inboxSettings.tenantId,
        set: { ...next, updatedBy: scope.auth.userId },
      })
      .returning()
    await audit(tx, scope, {
      action: 'inbox_settings.updated',
      entity: 'tenant',
      entityId: tenantId,
      diff: { before, after: next },
    })
    return { ...next, updatedAt: row?.updatedAt.toISOString() ?? new Date().toISOString() }
  })
}
