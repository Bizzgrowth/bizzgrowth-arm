/**
 * CLI de superadministradores de la PLATAFORMA. ÚNICA vía para conceder el rol: la API
 * pública no tiene ninguna ruta que lo haga y su rol de BD (app_admin) no puede escribir
 * `platform_admins`.
 *
 *   Instalación nueva (crea la primera inmobiliaria, su administrador con contraseña temporal y
 *   lo hace superadministrador):
 *                npm run plataforma:admin -- --crear --email tu@correo.com \
 *                  --nombre "Tu Nombre" --inmobiliaria "Mi Inmobiliaria"
 *   Desarrollo:  docker compose -f infra/docker/compose.dev.yaml run --rm --no-deps migrate \
 *                  npm run -s plataforma:admin -- --email persona@dominio.com
 *                npm run plataforma:admin -- --email persona@dominio.com --revocar
 *                npm run plataforma:admin -- --listar
 *   Producción:  docker compose -f infra/docker/compose.yaml run --rm migrate \
 *                  node dist/platform-admin.mjs --email persona@dominio.com
 *
 * Requiere DATABASE_OWNER_URL (escribe `platform_admins`) y DATABASE_ADMIN_URL (auditoría).
 * El usuario debe EXISTIR (cuenta de una inmobiliaria o una cuenta dedicada) y necesitará la
 * verificación en dos pasos activa para entrar a la consola (`/plataforma`).
 */
import { hostname, userInfo } from 'node:os'
import { resolveSecretFiles } from '../../config/secret-files'
import { createDb, createSqlClient } from '../../db/client'
import {
  auditPlatformAdminChange,
  grantPlatformAdmin,
  listPlatformAdmins,
  revokePlatformAdmin,
} from './admins'
import { createFirstAdmin } from './first-admin'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const has = (...names: string[]) => names.some((n) => process.argv.includes(n))

function operator(): string {
  let who = 'desconocido'
  try {
    who = userInfo().username
  } catch {
    // contenedor sin usuario con nombre
  }
  return `cli:${who}@${hostname()}`
}

const secretEnv = resolveSecretFiles()

async function main() {
  const ownerUrl = secretEnv.DATABASE_OWNER_URL
  const adminUrl = secretEnv.DATABASE_ADMIN_URL
  if (!ownerUrl || !adminUrl) {
    throw new Error('Faltan DATABASE_OWNER_URL y/o DATABASE_ADMIN_URL')
  }
  const owner = createSqlClient(ownerUrl, { max: 1 })
  const admin = createSqlClient(adminUrl, { max: 1 })
  try {
    if (has('--listar', '--list')) {
      const rows = await listPlatformAdmins(owner)
      if (rows.length === 0) console.log('[plataforma] no hay superadministradores')
      for (const r of rows) {
        const state = r.revokedAt ? `revocado ${r.revokedAt.toISOString()}` : 'vigente'
        const mfa = r.twoFactorEnabled ? '2FA activa' : 'SIN 2FA (no podrá entrar)'
        console.log(`[plataforma] ${r.email} · ${r.name} · ${state} · ${mfa} · ${r.grantedBy}`)
      }
      return
    }
    const email = arg('--email')
    if (!email || email.startsWith('--')) {
      throw new Error(
        'Uso: --email <correo> [--revocar] | --listar | --crear --email <correo> --nombre <nombre> --inmobiliaria <nombre>',
      )
    }
    const by = operator()
    if (has('--crear', '--create')) {
      const fullName = arg('--nombre')
      const tenantName = arg('--inmobiliaria')
      if (!fullName || fullName.startsWith('--') || !tenantName || tenantName.startsWith('--')) {
        throw new Error('Uso: --crear --email <correo> --nombre <nombre> --inmobiliaria <nombre>')
      }
      const handle = createDb(adminUrl, { max: 1 })
      try {
        const created = await createFirstAdmin(handle.db, { email, fullName, tenantName })
        console.log(`[plataforma] inmobiliaria creada: ${tenantName} (/p/${created.slug})`)
        console.log(`[plataforma] administrador: ${email}`)
        console.log(`[plataforma] contraseña temporal (cámbiala al entrar): ${created.password}`)
      } finally {
        await handle.close()
      }
    }
    if (has('--revocar', '--revoke')) {
      const r = await revokePlatformAdmin(owner, email, by)
      if (r.status !== 'revoked') {
        if (r.status === 'user_not_found') throw new Error(`No existe un usuario con ${email}`)
        console.log(`[plataforma] ${email} no era superadministrador vigente`)
        return
      }
      await auditPlatformAdminChange(admin, 'platform_admin.revoked', r.userId, by)
      console.log(`[plataforma] rol retirado a ${email}`)
      return
    }
    const r = await grantPlatformAdmin(owner, email, by)
    if (!r.ok) throw new Error(`No existe un usuario con ${email} (créalo o invítalo primero)`)
    if (r.status !== 'unchanged') {
      await auditPlatformAdminChange(admin, 'platform_admin.granted', r.userId, by)
    }
    const verb = { granted: 'concedido', restored: 'restaurado', unchanged: 'ya lo tenía' }[
      r.status
    ]
    console.log(`[plataforma] superadministrador ${verb}: ${email}`)
    if (!r.twoFactorEnabled) {
      console.log(
        '[plataforma] aviso: no tiene la verificación en dos pasos activa; se le pedirá al entrar',
      )
    }
  } finally {
    await Promise.all([owner.end({ timeout: 5 }), admin.end({ timeout: 5 })])
  }
}

main().catch((err: unknown) => {
  console.error(`[plataforma] error: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
