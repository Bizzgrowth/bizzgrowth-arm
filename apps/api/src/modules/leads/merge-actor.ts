import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { type AuditEntry, audit, auditSystem } from '../../lib/audit'
import type { Scope } from '../../lib/scope'

/**
 * Quién une dos leads: una persona del panel (con su sesión) o el SISTEMA al reconocer que
 * dos leads son el mismo cliente de WhatsApp (el número oculto apareció y ya era de otro
 * lead). Lo usan la fusión (`merge-core.ts`) y lo que re-vincula (`merge-relink.ts`).
 */
export interface MergeActor {
  tenantId: string
  userId: string | null
  fullName: string
  audit(tx: Tx, entry: AuditEntry): Promise<void>
}

export function actorOfScope(scope: Scope): MergeActor {
  return {
    tenantId: scope.auth.tenant.id,
    userId: scope.auth.userId,
    fullName: scope.auth.fullName,
    audit: (tx, entry) => audit(tx, scope, entry),
  }
}

/** Unión automática por identidad (sin usuario): auditada como `system`. */
export function systemActor(tenantId: string, fullName = 'Reconocimiento automático'): MergeActor {
  return {
    tenantId,
    userId: null,
    fullName,
    audit: (tx, entry) => auditSystem(tx, { ...entry, tenantId }),
  }
}

/**
 * la unión AUTOMÁTICA (el número oculto resultó ser de otro lead) corre en la transacción
 * del asistente o del asesor, cuyo rol no borra leads ni crea alias (RLS: solo admin). Como es
 * el SISTEMA quien la decide (no lo pide el usuario), se eleva `app.role` a `admin` solo durante
 * la fusión (mismo tenant: RLS sigue aislando la inmobiliaria) y se restaura al terminar. La
 * auditoría queda como `system` con `reason: whatsapp_identity`.
 */
export async function withMergeRights<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  const [row] = await tx.execute<{ role: string | null }>(
    sql`select current_setting('app.role', true) as role`,
  )
  const previous = row?.role ?? ''
  await tx.execute(sql`select set_config('app.role', 'admin', true)`)
  try {
    return await fn()
  } finally {
    await tx.execute(sql`select set_config('app.role', ${previous}, true)`)
  }
}
