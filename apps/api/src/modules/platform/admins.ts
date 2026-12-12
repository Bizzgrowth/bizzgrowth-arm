import type { Sql } from 'postgres'

/*
 * Alta y baja de SUPERADMINISTRADORES DE LA PLATAFORMA. Solo la CLI del servidor
 * (`cli.ts`) llama a estas funciones: `platform_admins` se escribe con el rol DUEÑO
 * (`DATABASE_OWNER_URL`, inmo_owner) porque la API (app_admin) solo puede LEERLA (migración
 * 0071), así que ningún fallo de la API puede conceder el rol. La auditoría (`audit_log`, RLS
 * forzada y solo inserción) se escribe con app_admin (`DATABASE_ADMIN_URL`).
 */

export interface PlatformAdminRow {
  email: string
  name: string
  twoFactorEnabled: boolean
  grantedBy: string
  createdAt: Date
  revokedAt: Date | null
}

export type GrantResult =
  | {
      ok: true
      userId: string
      status: 'granted' | 'restored' | 'unchanged'
      twoFactorEnabled: boolean
    }
  | { ok: false; reason: 'user_not_found' }

const normalize = (email: string) => email.trim().toLowerCase()

/** Concede (o restaura) el rol a un usuario EXISTENTE de Better Auth (no crea cuentas). */
export async function grantPlatformAdmin(
  sql: Sql,
  email: string,
  grantedBy: string,
): Promise<GrantResult> {
  return sql.begin(async (tx) => {
    const [u] = await tx<{ id: string; two_factor_enabled: boolean }[]>`
      select id, two_factor_enabled from auth."user" where lower(email) = ${normalize(email)}`
    if (!u) return { ok: false as const, reason: 'user_not_found' as const }
    const [current] = await tx<{ revoked_at: Date | null }[]>`
      select revoked_at from public.platform_admins where user_id = ${u.id} for update`
    let status: 'granted' | 'restored' | 'unchanged'
    if (!current) {
      await tx`insert into public.platform_admins (user_id, role, granted_by)
        values (${u.id}, 'superadmin', ${grantedBy})`
      status = 'granted'
    } else if (current.revoked_at) {
      await tx`update public.platform_admins
        set revoked_at = null, granted_by = ${grantedBy}, created_at = now()
        where user_id = ${u.id}`
      status = 'restored'
    } else {
      status = 'unchanged'
    }
    return { ok: true as const, userId: u.id, status, twoFactorEnabled: u.two_factor_enabled }
  })
}

/** Retira el rol (queda la fila con `revoked_at` para la trazabilidad). */
export async function revokePlatformAdmin(
  sql: Sql,
  email: string,
  revokedBy: string,
): Promise<{ status: 'revoked'; userId: string } | { status: 'not_admin' | 'user_not_found' }> {
  return sql.begin(async (tx) => {
    const [u] = await tx<{ id: string }[]>`
      select id from auth."user" where lower(email) = ${normalize(email)}`
    if (!u) return { status: 'user_not_found' as const }
    const rows = await tx`update public.platform_admins
      set revoked_at = now(), granted_by = granted_by || ' · revocado: ' || ${revokedBy}
      where user_id = ${u.id} and revoked_at is null returning user_id`
    if (rows.length === 0) return { status: 'not_admin' as const }
    return { status: 'revoked' as const, userId: u.id }
  })
}

export async function listPlatformAdmins(sql: Sql): Promise<PlatformAdminRow[]> {
  const rows = await sql<
    {
      email: string
      name: string
      two_factor_enabled: boolean
      granted_by: string
      created_at: Date
      revoked_at: Date | null
    }[]
  >`select u.email, u.name, u.two_factor_enabled, p.granted_by, p.created_at, p.revoked_at
    from public.platform_admins p join auth."user" u on u.id = p.user_id
    order by p.revoked_at nulls first, p.created_at`
  return rows.map((r) => ({
    email: r.email,
    name: r.name,
    twoFactorEnabled: r.two_factor_enabled,
    grantedBy: r.granted_by,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  }))
}

/** Deja la concesión/retirada en `audit_log` (sin tenant, cadena `system`). Con app_admin. */
export async function auditPlatformAdminChange(
  adminSql: Sql,
  action: 'platform_admin.granted' | 'platform_admin.revoked',
  userId: string,
  by: string,
): Promise<void> {
  await adminSql`insert into public.audit_log
    (tenant_id, actor_user_id, actor_type, action, entity, entity_id, diff)
    values (null, null, 'system', ${action}, 'platform_admin', ${userId},
      ${adminSql.json({ by, via: 'cli' })})`
}
