import {
  type Permission,
  roleHasPermission,
  type TenantPlan,
  type UserRole,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps, AuthContext } from '../../context'
import { tenants, users } from '../../db/schema'
import { type TenantContext, withTenant } from '../../db/tenant'
import type { Scope } from '../../lib/scope'
import type { MemberRow } from './gate'

/*
 * el «Scope» con el que el copiloto llama a los MISMOS servicios del panel (propiedades,
 * multimedia, bandeja, escalaciones…): RLS del tenant del canal, auditoría «desde WhatsApp por
 * <persona>» (`auth.copilot`, lib/audit.ts) y, si la persona está vinculada a un usuario ACTIVO
 * del equipo, actúa como ese usuario (su rol rige las reglas de cada servicio). Sin usuario: rol
 * `agent` sin usuario; los servicios que necesitan un usuario (tomar un chat, escalaciones) los
 * frena el registro de acciones antes (`needsUser`).
 *
 * Auditoría A1 (paridad con el panel): los permisos EFECTIVOS salen de `ROLE_PERMISSIONS` del rol
 * REAL del usuario vinculado (un usuario «solo lectura» sigue siendo solo lectura: no se convierte
 * en asesor, y la RLS tampoco le deja escribir). Sin usuario vinculado: actúa como el Empleado
 * IA con los permisos de un asesor (`agent`), y solo si la persona tiene el nivel «Consultar y
 * hacer cambios» (lo exige el registro). Auditoría M1: si la persona está vinculada a un usuario que
 * ya no está ACTIVO (desactivado o borrado), `linkedUserGone` y no se ejecuta nada.
 */

export type ScopeDeps = Pick<AppDeps, 'data' | 'dbs' | 'logger'>

export interface CopilotScope extends Scope {
  /** Usuario del equipo con el que actúa (null = sin usuario vinculado). */
  teamUser: { id: string; role: UserRole; name: string } | null
  /** Rol con que actúa (el del usuario vinculado o `agent` = Empleado IA). */
  effectiveRole: UserRole
  /** ¿Ese rol tiene el permiso del panel? (auditoría A1). */
  can(permission: Permission): boolean
  /** Vinculada a un usuario que ya no está activo o fue borrado (auditoría M1). */
  linkedUserGone: boolean
}

export async function copilotScope(
  deps: ScopeDeps,
  tenantId: string,
  member: MemberRow,
  sender: string,
): Promise<CopilotScope> {
  const { tenant, user } = await deps.data.withSystem(
    async (tx) => {
      const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId))
      const [u] = member.userId
        ? await tx
            .select({ id: users.id, role: users.role, name: users.fullName, email: users.email })
            .from(users)
            .where(
              and(
                eq(users.id, member.userId),
                eq(users.tenantId, tenantId),
                eq(users.isActive, true),
              ),
            )
        : []
      return { tenant: t, user: u }
    },
    { readOnly: true },
  )
  if (!tenant) throw new Error('copiloto: inmobiliaria inexistente')
  const role = (user?.role as UserRole | undefined) ?? 'agent'
  const linkedUserGone = Boolean(member.userId) && !user
  const auth: AuthContext = {
    userId: user?.id ?? '',
    sessionId: `copilot:${member.id}`,
    sessionExpiresAt: new Date(Date.now() + 10 * 60_000),
    email: user?.email ?? '',
    fullName: user?.name ?? member.name,
    role,
    tenant: {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      logoUrl: tenant.logoUrl ?? null,
      plan: tenant.plan as TenantPlan,
    },
    copilot: { memberId: member.id, name: member.name, sender, userId: user?.id ?? null },
  }
  const ctx: TenantContext = {
    tenantId,
    userId: user?.id ?? null,
    role: auth.role,
    // Sin usuario vinculado, lo que cambie lo anota la base como del Empleado IA.
    ...(user ? {} : { actor: 'assistant' as const }),
  }
  return {
    auth,
    db: {
      run: (fn, options) => withTenant(deps.dbs.app, ctx, fn, options),
      read: (fn) => withTenant(deps.dbs.app, ctx, fn, { readOnly: true }),
    },
    log: deps.logger,
    clientIp: '',
    teamUser: user ? { id: user.id, role, name: user.name } : null,
    effectiveRole: role,
    can: (permission) => !linkedUserGone && roleHasPermission(role, permission),
    linkedUserGone,
  }
}
