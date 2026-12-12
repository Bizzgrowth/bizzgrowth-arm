/**
 * Medición de búsquedas de texto: para cada listado corre varios términos reales (raros,
 * comunes, con tildes, parciales, teléfonos, códigos y sin resultados), N veces cada uno tras un
 * calentamiento, y da p50/p95 de TODAS las muestras del listado. Cada llamada es el MISMO
 * servicio que la ruta HTTP, como `app_user` con el tenant (RLS) o `app_public` en el portal.
 * Repite el primer término de cada listado con EXPLAIN (ANALYZE, BUFFERS) en ese contexto.
 *
 *   npx tsx scripts/carga/medir-busquedas.ts --etiqueta=antes [--solo=leads] [--repeticiones=5]
 *
 * Resultado: tabla en consola y `.cache/carga/busquedas-<etiqueta>.{json,md}` (no versionado).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  escalationListQuerySchema,
  leadBoardQuerySchema,
  leadListQuerySchema,
  ownerListQuerySchema,
  portalPropertyQuerySchema,
  propertyListQuerySchema,
  publicPropertyQuerySchema,
} from '@inmobiliaria/contracts'
import { listEscalations } from '../../apps/api/src/modules/escalations/service'
import { getBoard, listLeads } from '../../apps/api/src/modules/leads/service'
import { listOwners } from '../../apps/api/src/modules/owners/service'
import { listProperties } from '../../apps/api/src/modules/properties/service'
import { listPortal } from '../../apps/api/src/modules/public/portal'
import { listProperties as listPublicProperties } from '../../apps/api/src/modules/public/service'
import { capturadas, crearConexiones, referencia, scopeDe } from './contexto'
import { nombreBase } from './entorno'

const aqui = dirname(fileURLToPath(import.meta.url))
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1]

interface Listado {
  nombre: string
  modo: 'tenant' | 'public'
  terminos: string[]
  correr: (termino: string) => Promise<unknown>
}

/** Términos: raros, comunes, con y sin tildes, parciales, teléfono, código y sin resultados. */
const TERMINOS = {
  leads: ['valentina castro', '300012', 'gómez', 'gomez', 'catalina', 'cliente123', 'ramirez', 'zzzz'],
  propiedades: ['chapinero', 'kennedy', 'prop-0123', 'calle 9 #', 'bocagrande', 'bogota', 'zzzz'],
  propietarios: ['restrepo', 'pedro', '6000001', 'maría garcía', 'garcia', 'zzzz'],
  escalaciones: ['esc-0001', 'valentina', 'gómez', '300012', 'zzzz'],
  paleta: ['cat', 'gomez', 'chapi', 'rest', '3000', 'zzzz'],
  portal: ['poblado', 'chapinero', 'laureles', 'apartamento', 'prop-01', 'zzzz'],
}

function percentil(ordenados: number[], p: number): number {
  if (ordenados.length === 0) return 0
  const i = Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1)
  return Math.round((ordenados[Math.max(0, i)] ?? 0) * 10) / 10
}

async function main() {
  const apiEnv = join(aqui, '../../apps/api/.env')
  if (existsSync(apiEnv)) process.loadEnvFile(apiEnv)
  const etiqueta = arg('etiqueta') ?? 'medicion'
  const solo = arg('solo')
  const repeticiones = Number(arg('repeticiones') ?? 5)
  const cx = crearConexiones(nombreBase())
  const s1 = scopeDe(cx, 1)
  const deps = {
    dbs: cx.dbs,
    data: cx.data,
    storage: { urlFor: (k: string) => `/media/${k}` },
    env: { PUBLIC_FACETS_CACHE_SECONDS: 300 },
  } as never
  const todos: Listado[] = [
    { nombre: 'leads', modo: 'tenant', terminos: TERMINOS.leads, correr: (search) => listLeads(s1, leadListQuerySchema.parse({ search })) },
    { nombre: 'leads: tablero', modo: 'tenant', terminos: TERMINOS.leads, correr: (search) => getBoard(s1, leadBoardQuerySchema.parse({ search })) },
    { nombre: 'propiedades', modo: 'tenant', terminos: TERMINOS.propiedades, correr: (search) => listProperties(deps, s1, propertyListQuerySchema.parse({ search })) },
    { nombre: 'propietarios', modo: 'tenant', terminos: TERMINOS.propietarios, correr: (search) => listOwners(s1, ownerListQuerySchema.parse({ search })) },
    { nombre: 'escalaciones', modo: 'tenant', terminos: TERMINOS.escalaciones, correr: (search) => listEscalations(s1, escalationListQuerySchema.parse({ search })) },
    {
      nombre: 'paleta Ctrl+K',
      modo: 'tenant',
      terminos: TERMINOS.paleta,
      // La paleta pide los tres dominios a la vez con 5 resultados (`palette-search.ts`).
      correr: (search) =>
        Promise.all([
          listLeads(s1, leadListQuerySchema.parse({ search, pageSize: 5 })),
          listProperties(deps, s1, propertyListQuerySchema.parse({ search, pageSize: 5 })),
          listOwners(s1, ownerListQuerySchema.parse({ search, pageSize: 5 })),
        ]),
    },
    { nombre: 'portal', modo: 'public', terminos: TERMINOS.portal, correr: (search) => listPortal(deps, portalPropertyQuerySchema.parse({ search })) },
    {
      nombre: 'catálogo inmobiliaria',
      modo: 'public',
      terminos: TERMINOS.portal,
      correr: (search) => listPublicProperties(deps, referencia(1).slug, publicPropertyQuerySchema.parse({ search })),
    },
  ]
  const listados = todos.filter((l) => !solo || new RegExp(solo, 'i').test(l.nombre))

  const filas: string[] = []
  const resultados: object[] = []
  try {
    for (const l of listados) {
      const muestras: number[] = []
      const porTermino: [string, number][] = []
      let planes: unknown[] = []
      for (const [k, termino] of l.terminos.entries()) {
        await l.correr(termino) // calentamiento
        const propias: number[] = []
        for (let i = 0; i < repeticiones; i++) {
          capturadas.length = 0
          const t = performance.now()
          await l.correr(termino)
          propias.push(performance.now() - t)
        }
        muestras.push(...propias)
        propias.sort((a, b) => a - b)
        porTermino.push([termino, percentil(propias, 50)])
        if (k === 0) planes = await explicar(cx, l.modo, [...capturadas])
      }
      muestras.sort((a, b) => a - b)
      const r = { listado: l.nombre, p50: percentil(muestras, 50), p95: percentil(muestras, 95), max: percentil(muestras, 100), porTermino, planes }
      resultados.push(r)
      filas.push(`| ${l.nombre} | ${r.p50} | ${r.p95} | ${r.max} | ${porTermino.map(([t, ms]) => `${t}: ${ms}`).join(' · ')} |`)
      console.log(`${l.nombre.padEnd(24)} p50 ${String(r.p50).padStart(7)} ms   p95 ${String(r.p95).padStart(7)} ms`)
    }
  } finally {
    await cx.cerrar()
  }
  const md = ['| Listado | p50 ms | p95 ms | máx ms | Mediana por término (ms) |', '|---|---:|---:|---:|---|', ...filas].join('\n')
  const dir = join(aqui, '../../.cache/carga')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `busquedas-${etiqueta}.json`), JSON.stringify(resultados, null, 2))
  writeFileSync(join(dir, `busquedas-${etiqueta}.md`), `${md}\n`)
  console.log(`\n${md}\n\nGuardado en .cache/carga/busquedas-${etiqueta}.{json,md}`)
}

type Cx = ReturnType<typeof crearConexiones>

/** EXPLAIN (ANALYZE, BUFFERS) de cada SELECT capturado, en el mismo contexto que la API. */
async function explicar(cx: Cx, modo: 'tenant' | 'public', consultas: typeof capturadas) {
  const ref = referencia(1)
  const planes: unknown[] = []
  for (const c of consultas) {
    if (c.pool !== 'app' || !/^\s*(select|with)\b/i.test(c.sql)) continue
    const plan = await cx.app.client.begin(async (tx) => {
      if (modo === 'tenant') {
        await tx`select set_config('app.tenant_id', ${ref.tenantId}, true),
          set_config('app.user_id', ${ref.adminId}, true), set_config('app.role', 'admin', true)`
      } else {
        await tx.unsafe('set local role app_public')
      }
      const [row] = await tx.unsafe(`explain (analyze, buffers, format json) ${c.sql}`, c.params as never[])
      return (row?.['QUERY PLAN'] as unknown[])[0]
    })
    planes.push({ sql: c.sql, plan })
  }
  return planes
}

main().catch((err: unknown) => {
  console.error('[medir-busquedas] error:', err)
  process.exit(1)
})
