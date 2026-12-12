import { CONSENT_TEXTS, LEGAL_DOCUMENTS } from '@inmobiliaria/contracts'
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm'
import type { Db, Tx } from '../db/client'
import { consentRecords } from '../db/schema'
import { withSystem } from '../db/tenant'
import { recordConsent } from '../modules/consents/record'
import type { RequestMeta } from './security'

/*
 * Aceptación de términos y autorización de datos de la cuenta del panel (`panel_account`):
 *  - al ACTIVAR la cuenta la página de la invitación (`/reset-password?invite=1`) exige la
 *    casilla y envía `acceptLegal: true` con el restablecimiento. El hook `before` de Better Auth
 *    la anota para el dueño del token (y la quita del cuerpo) y `onPasswordReset` la registra SOLO
 *    si la contraseña se cambió de verdad. Mapa en memoria con caducidad corta: la petición entra y
 *    termina en el mismo proceso;
 *  - después: quien no la tiene VIGENTE (activada sin la casilla, o cambió la versión del
 *    texto o de los términos) la da él mismo desde la pantalla de aceptación del panel
 *    (`POST /v1/users/me/legal-acceptance`). La sesión lo indica con `legalAcceptanceRequired`.
 * La evidencia es siempre del PROPIO titular: usuario y tenant salen de la sesión, nunca del cuerpo.
 */

const PENDING_TTL_MS = 60_000
const pending = new Map<string, number>()

/** Versión vigente del texto `panel_account` y de los términos a los que remite. */
export function currentPanelAcceptance(): { consentVersion: string; documentVersion: string } {
  const text = CONSENT_TEXTS.panel_account
  return { consentVersion: text.version, documentVersion: LEGAL_DOCUMENTS[text.document].version }
}

/**
 * Condición SQL «el usuario tiene la aceptación vigente» (para `select` o `where`): una fila de
 * `panel_account` del mismo usuario y tenant con la versión ACTUAL del texto y de los términos.
 */
export function hasCurrentPanelAcceptance(userId: SQLWrapper, tenantId: SQLWrapper): SQL<boolean> {
  const { consentVersion, documentVersion } = currentPanelAcceptance()
  return sql<boolean>`exists (
    select 1 from ${consentRecords}
    where ${consentRecords.tenantId} = ${tenantId}
      and ${consentRecords.subjectType} = 'user'
      and ${consentRecords.subjectId} = ${userId}
      and ${consentRecords.purpose} = 'panel_account'
      and ${consentRecords.consentVersion} = ${consentVersion}
      and ${consentRecords.documentVersion} = ${documentVersion}
  )`
}

interface PanelUser {
  id: string
  tenantId: string | null
}

async function insertPanelAcceptance(tx: Tx, u: PanelUser, meta: RequestMeta) {
  return recordConsent(tx, {
    tenantId: u.tenantId,
    subjectType: 'user',
    subjectId: u.id,
    purpose: 'panel_account',
    channel: 'web',
    ip: meta.ip,
    userAgent: meta.userAgent,
  })
}

/** Lee y quita `acceptLegal` del cuerpo; si es `true`, la deja pendiente para ese usuario. */
export function takeLegalAcceptance(
  body: Record<string, unknown>,
  userId: string | null,
): Record<string, unknown> {
  const { acceptLegal, ...rest } = body
  const now = Date.now()
  for (const [id, at] of pending) if (now - at > PENDING_TTL_MS) pending.delete(id)
  if (acceptLegal === true && userId) pending.set(userId, now)
  return rest
}

/** Si el usuario aceptó en esta petición, guarda la evidencia (tenant del usuario). */
export async function recordPendingLegalAcceptance(
  adminDb: Db,
  user: PanelUser,
  meta: RequestMeta,
): Promise<boolean> {
  const at = pending.get(user.id)
  pending.delete(user.id)
  if (at === undefined || Date.now() - at > PENDING_TTL_MS) return false
  await withSystem(adminDb, (tx) => insertPanelAcceptance(tx, user, meta))
  return true
}

/**
 * Registra la aceptación del propio usuario si aún no tiene la vigente (idempotente: dos
 * envíos seguidos no duplican la evidencia). Rol de sistema porque la tabla solo admite
 * inserciones de quien escribe en el tenant y también acepta el rol de solo lectura; el titular
 * es siempre el de la sesión. Bloqueo por usuario para que dos pestañas no inserten dos filas.
 */
export async function acceptPanelTerms(
  adminDb: Db,
  user: { id: string; tenantId: string },
  meta: RequestMeta,
): Promise<{ alreadyAccepted: boolean }> {
  return withSystem(adminDb, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`legal-acceptance:${user.id}`}))`)
    const [row] = await tx.execute<{ ok: boolean }>(
      sql`select ${hasCurrentPanelAcceptance(sql`${user.id}::uuid`, sql`${user.tenantId}::uuid`)} as ok`,
    )
    if (row?.ok) return { alreadyAccepted: true }
    await insertPanelAcceptance(tx, user, meta)
    return { alreadyAccepted: false }
  })
}
