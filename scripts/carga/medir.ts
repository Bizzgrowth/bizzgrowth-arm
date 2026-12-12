/**
 * Medición: corre cada caso de `casos.ts` contra la base de carga (mediana de N corridas
 * tras un calentamiento) y repite cada consulta capturada con EXPLAIN (ANALYZE, BUFFERS) en el
 * MISMO contexto que la API (app_user + tenant con RLS, o app_public).
 *
 *   npx tsx scripts/carga/medir.ts --etiqueta=antes [--solo=leads] [--repeticiones=5]
 *
 * Resultado: tabla en consola y `.cache/carga/<etiqueta>.json` + `.md` (planes completos en el JSON).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Caso, casos, datosDeReferencia } from './casos'
import { type Capturada, type Conexiones, capturadas, crearConexiones, referencia } from './contexto'
import { nombreBase } from './entorno'

const aqui = dirname(fileURLToPath(import.meta.url))
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1]

interface Plan {
  'Execution Time': number
  Plan: { 'Node Type': string; 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number }
}

interface ConsultaMedida {
  sql: string
  ms: number
  bloques: number
  nodo: string
  plan: Plan
}

interface Resultado {
  caso: string
  grupo: string
  medianaMs: number
  minMs: number
  consultas: ConsultaMedida[]
}

const IGNORAR = /^(select set_config|set local role|begin|commit|rollback)/i

async function explicar(cx: Conexiones, caso: Caso, c: Capturada): Promise<ConsultaMedida | null> {
  if (IGNORAR.test(c.sql.trim()) || !/^\s*(select|with)\b/i.test(c.sql)) return null
  const client = c.pool === 'admin' ? cx.admin.client : cx.app.client
  const ref = referencia(caso.t)
  const plan = await client.begin(async (tx) => {
    if (c.pool === 'app' && caso.modo === 'tenant') {
      await tx`select set_config('app.tenant_id', ${ref.tenantId}, true),
        set_config('app.user_id', ${caso.grupo === 'asistente' ? '' : ref.adminId}, true),
        set_config('app.role', ${caso.grupo === 'asistente' ? 'agent' : 'admin'}, true)`
    } else if (c.pool === 'app') {
      await tx.unsafe('set local role app_public')
    }
    const [row] = await tx.unsafe(`explain (analyze, buffers, format json) ${c.sql}`, c.params as never[])
    return (row?.['QUERY PLAN'] as Plan[])[0] as Plan
  })
  const p = plan.Plan
  return {
    sql: c.sql,
    ms: Math.round(plan['Execution Time'] * 10) / 10,
    bloques: (p['Shared Hit Blocks'] ?? 0) + (p['Shared Read Blocks'] ?? 0),
    nodo: p['Node Type'],
    plan,
  }
}

async function medir(cx: Conexiones, caso: Caso, repeticiones: number): Promise<Resultado> {
  await caso.correr() // calentamiento
  const tiempos: number[] = []
  for (let i = 0; i < repeticiones; i++) {
    capturadas.length = 0
    const t = performance.now()
    await caso.correr()
    tiempos.push(performance.now() - t)
  }
  const ultimas = [...capturadas]
  const consultas: ConsultaMedida[] = []
  for (const c of ultimas) {
    const m = await explicar(cx, caso, c)
    if (m) consultas.push(m)
  }
  tiempos.sort((a, b) => a - b)
  const r1 = (n: number) => Math.round(n * 10) / 10
  return {
    caso: caso.nombre,
    grupo: caso.grupo,
    medianaMs: r1(tiempos[Math.floor(tiempos.length / 2)] ?? 0),
    minMs: r1(tiempos[0] ?? 0),
    consultas,
  }
}

function tabla(rs: Resultado[]): string {
  const filas = rs.map((r) => {
    const peor = [...r.consultas].sort((a, b) => b.ms - a.ms)[0]
    const bloques = r.consultas.reduce((n, c) => n + c.bloques, 0)
    return `| ${r.caso} | ${r.medianaMs} | ${r.consultas.length} | ${peor?.ms ?? 0} | ${peor?.nodo ?? ''} | ${bloques} |`
  })
  return [
    '| Caso | Mediana ms | Consultas | SQL más lenta ms | Nodo raíz | Bloques (8 kB) |',
    '|---|---:|---:|---:|---|---:|',
    ...filas,
  ].join('\n')
}

async function main() {
  const apiEnv = join(aqui, '../../apps/api/.env')
  if (existsSync(apiEnv)) process.loadEnvFile(apiEnv)
  const etiqueta = arg('etiqueta') ?? 'medicion'
  const solo = arg('solo')
  const repeticiones = Number(arg('repeticiones') ?? 5)
  const cx = crearConexiones(nombreBase())
  try {
    const ref = await datosDeReferencia(cx)
    const lista = casos(cx, ref).filter((c) => !solo || new RegExp(solo, 'i').test(c.nombre))
    const resultados: Resultado[] = []
    const dir = join(aqui, '../../.cache/carga')
    mkdirSync(dir, { recursive: true })
    for (const caso of lista) {
      const r = await medir(cx, caso, repeticiones)
      resultados.push(r)
      console.log(`${r.caso.padEnd(36)} ${String(r.medianaMs).padStart(9)} ms  (${r.consultas.length} consultas)`)
      // Se guarda tras cada caso: una corrida larga interrumpida conserva lo medido.
      writeFileSync(join(dir, `${etiqueta}.json`), JSON.stringify(resultados, null, 2))
      writeFileSync(join(dir, `${etiqueta}.md`), `${tabla(resultados)}\n`)
    }
    console.log(`\n${tabla(resultados)}\n\nGuardado en .cache/carga/${etiqueta}.{json,md}`)
  } finally {
    await cx.cerrar()
  }
}

main().catch((err: unknown) => {
  console.error('[medir] error:', err)
  process.exit(1)
})
