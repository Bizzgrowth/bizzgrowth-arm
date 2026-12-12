import { and, asc, eq } from 'drizzle-orm'
import type { Logger } from 'pino'
import type { AuthContext, RequestDb } from '../../context'
import type { Db } from '../../db/client'
import { tenants, users } from '../../db/schema'
import { withSystem, withTenant } from '../../db/tenant'
import type { StorageService } from '../../integrations/storage'
import type { Scope } from '../../lib/scope'
import { CHECKS } from './checks'

/**
 * Comprobación de contrato con datos reales. Por cada inmobiliaria activa llama a las
 * lecturas principales del panel (`checks.ts`) con un scope de administrador de ESA inmobiliaria
 * (RLS de `app_user`, transacción READ ONLY) y valida cada respuesta con el esquema de
 * `packages/contracts`. Origen:  el dashboard cayó porque un lead sin número sacaba
 * la respuesta del esquema y la web la rechazaba.
 *
 * Solo lectura: `app_admin` (BYPASSRLS) únicamente lista inmobiliarias y su administrador; los
 * datos de negocio se leen siempre con `app_user` y su contexto de tenant. El informe NO lleva
 * datos personales: solo id de la inmobiliaria, servicio y ruta del error (índices de lista
 * normalizados a `[]`), código y mensaje del esquema.
 */

export interface Fallo {
  tenantId: string
  servicio: string
  /** Rutas Zod distintas con su mensaje y cuántas veces se repite (una por fila en las listas). */
  errores: { ruta: string; codigo: string; mensaje: string; veces: number }[]
}

export interface ResultadoContratos {
  inmobiliarias: number
  consultas: number
  fallos: Fallo[]
}

export interface OpcionesContratos {
  adminDb: Db
  appDb: Db
  storage: StorageService
  log: Logger
  /** Solo estas inmobiliarias (pruebas / `--inmobiliaria=<id>`); por defecto todas las activas. */
  tenantIds?: string[]
  now?: Date
}

/** Máximo de rutas distintas que se listan por servicio (el resto solo se cuenta). */
const MAX_RUTAS = 6
/** Id sin usuario real: administrador sin cuenta activa (la RLS solo necesita tenant y rol). */
const SIN_USUARIO = '00000000-0000-0000-0000-000000000000'

const rutaNormal = (path: PropertyKey[]) =>
  path.map((p) => (typeof p === 'number' ? '[]' : String(p))).join('.') || '(raíz)'

/** Quita lo que no es JSON (fechas → texto), como hace `c.json` antes de que lo lea la web. */
const comoJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null))

/** Acceso de solo lectura: tanto `run` como `read` abren una transacción READ ONLY con RLS. */
function soloLectura(
  appDb: Db,
  ctx: { tenantId: string; userId: string; role: 'admin' },
): RequestDb {
  return {
    run: (fn) => withTenant(appDb, ctx, fn, { readOnly: true }),
    read: (fn) => withTenant(appDb, ctx, fn, { readOnly: true }),
  }
}

async function inmobiliariasActivas(adminDb: Db, solo?: string[]) {
  return withSystem(
    adminDb,
    async (tx) => {
      const rows = await tx
        .select({
          id: tenants.id,
          name: tenants.name,
          slug: tenants.slug,
          logoUrl: tenants.logoUrl,
        })
        .from(tenants)
        .where(eq(tenants.status, 'active'))
        .orderBy(asc(tenants.createdAt))
      const out = []
      for (const t of rows) {
        if (solo && !solo.includes(t.id)) continue
        const [admin] = await tx
          .select({ id: users.id, email: users.email, fullName: users.fullName })
          .from(users)
          .where(and(eq(users.tenantId, t.id), eq(users.role, 'admin'), eq(users.isActive, true)))
          .orderBy(asc(users.createdAt))
          .limit(1)
        out.push({ tenant: t, admin })
      }
      return out
    },
    { readOnly: true },
  )
}

function authDe(
  t: { id: string; name: string; slug: string; logoUrl: string | null },
  a?: {
    id: string
    email: string
    fullName: string
  },
): AuthContext {
  return {
    userId: a?.id ?? SIN_USUARIO,
    sessionId: SIN_USUARIO,
    sessionExpiresAt: new Date(Date.now() + 60_000),
    email: a?.email ?? 'contratos@localhost',
    fullName: a?.fullName ?? 'Comprobación de contratos',
    role: 'admin',
    tenant: { id: t.id, name: t.name, slug: t.slug, logoUrl: t.logoUrl, plan: 'esencial' },
  }
}

export async function verificarContratos(opts: OpcionesContratos): Promise<ResultadoContratos> {
  const now = opts.now ?? new Date()
  const lista = await inmobiliariasActivas(opts.adminDb, opts.tenantIds)
  const resultado: ResultadoContratos = { inmobiliarias: lista.length, consultas: 0, fallos: [] }

  for (const { tenant, admin } of lista) {
    const auth = authDe(tenant, admin)
    const scope: Scope = {
      auth,
      db: soloLectura(opts.appDb, { tenantId: tenant.id, userId: auth.userId, role: 'admin' }),
      log: opts.log,
      clientIp: '127.0.0.1',
    }
    const muestras = new Map<string, unknown>()
    const ctx = {
      scope,
      storage: opts.storage,
      now,
      sample: (name: string) => muestras.get(name),
    }
    for (const check of CHECKS) {
      let pendiente: Promise<unknown> | null
      try {
        pendiente = check.call(ctx)
      } catch (err) {
        pendiente = Promise.reject(err)
      }
      if (!pendiente) continue
      resultado.consultas++
      try {
        const json = comoJson(await pendiente)
        muestras.set(check.name, json)
        const parsed = check.schema.safeParse(json)
        if (parsed.success) continue
        const porRuta = new Map<string, Fallo['errores'][number]>()
        for (const i of parsed.error.issues) {
          const ruta = rutaNormal(i.path)
          const clave = `${ruta}|${i.code}`
          const ya = porRuta.get(clave)
          if (ya) ya.veces++
          else porRuta.set(clave, { ruta, codigo: i.code, mensaje: i.message, veces: 1 })
        }
        resultado.fallos.push({
          tenantId: tenant.id,
          servicio: check.name,
          errores: [...porRuta.values()].slice(0, MAX_RUTAS),
        })
      } catch (err) {
        // Solo el tipo y el código: el mensaje de la base puede traer valores de una fila.
        const e = err as { name?: string; code?: string }
        resultado.fallos.push({
          tenantId: tenant.id,
          servicio: check.name,
          errores: [
            {
              ruta: '(consulta)',
              codigo: e.code ?? e.name ?? 'Error',
              mensaje: 'el servicio lanzó una excepción',
              veces: 1,
            },
          ],
        })
      }
    }
  }
  return resultado
}

/** Texto del informe (lo que imprime el CLI): una línea si todo bien, o la lista de fallas. */
export function informe(r: ResultadoContratos): string {
  if (r.fallos.length === 0) {
    return `contratos OK (${r.inmobiliarias} inmobiliarias, ${r.consultas} consultas)`
  }
  const lineas = [
    `contratos FALLAN (${r.fallos.length} de ${r.consultas} consultas, ${r.inmobiliarias} inmobiliarias)`,
  ]
  for (const f of r.fallos) {
    lineas.push(`- inmobiliaria ${f.tenantId} · ${f.servicio}`)
    for (const e of f.errores) {
      lineas.push(`    ${e.ruta} [${e.codigo}] ${e.mensaje}${e.veces > 1 ? ` (x${e.veces})` : ''}`)
    }
  }
  return lineas.join('\n')
}
