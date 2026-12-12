// Serie temporal de una corrida de k6: por ventana de VENTANA_S segundos, RPS, errores,
// p50/p95/p99 de todas las peticiones y CPU/RAM de la API y la base (docker-stats.csv del
// muestreo de stack.sh) y conexiones a PostgreSQL. Uso:
//   node scripts/carga/k6/analizar.mjs .cache/carga-k6/resultados/<corrida> [ventana_s]
// Salida: tabla Markdown por la salida estándar (stack.sh la guarda en series.md).
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createGunzip } from 'node:zlib'

const dir = process.argv[2]
const ventana = Number(process.argv[3] || 15)
if (!dir) {
  console.error('uso: node analizar.mjs <carpeta de la corrida> [ventana_s]')
  process.exit(2)
}

const pct = (arr, p) => {
  if (!arr.length) return null
  arr.sort((a, b) => a - b)
  return arr[Math.min(arr.length - 1, Math.ceil((p / 100) * arr.length) - 1)]
}

async function leerK6() {
  const archivo = join(dir, 'metricas.csv.gz')
  const cubos = new Map()
  if (!existsSync(archivo)) return cubos
  const rl = createInterface({ input: createReadStream(archivo).pipe(createGunzip()) })
  let cols = null
  for await (const linea of rl) {
    const c = linea.split(',')
    if (!cols) {
      cols = Object.fromEntries(c.map((n, i) => [n, i]))
      continue
    }
    const metrica = c[cols.metric_name]
    if (metrica !== 'http_req_duration' && metrica !== 'http_req_failed') continue
    if (c[cols.name] === 'setup' || c[cols.name] === 'marca') continue
    const t = Math.floor(Number(c[cols.timestamp]) / ventana) * ventana
    let b = cubos.get(t)
    if (!b) {
      b = { dur: [], fallos: 0, total: 0 }
      cubos.set(t, b)
    }
    if (metrica === 'http_req_duration') b.dur.push(Number(c[cols.metric_value]))
    else {
      b.total++
      if (Number(c[cols.metric_value]) === 1) b.fallos++
    }
  }
  return cubos
}

/** CPU (%) y memoria (MiB) promedio por ventana y contenedor. */
function leerStats() {
  const f = join(dir, 'docker-stats.csv')
  const out = new Map()
  if (!existsSync(f)) return out
  for (const linea of readFileSync(f, 'utf8').split('\n').slice(1)) {
    const [t, nombre, cpu, mem] = linea.split(';')
    if (!nombre) continue
    const servicio = nombre.replace(/^inmo-carga-/, '').replace(/-1$/, '')
    const v = Math.floor(Number(t) / ventana) * ventana
    const mib = /([\d.]+)(GiB|MiB|KiB)/.exec(mem ?? '')
    const m = mib ? Number(mib[1]) * (mib[2] === 'GiB' ? 1024 : mib[2] === 'KiB' ? 1 / 1024 : 1) : 0
    const k = `${v}|${servicio}`
    const acc = out.get(k) ?? { cpu: 0, mem: 0, n: 0 }
    acc.cpu += Number.parseFloat(cpu)
    acc.mem += m
    acc.n++
    out.set(k, acc)
  }
  return out
}

function leerConexiones() {
  const f = join(dir, 'pg-conexiones.csv')
  const out = new Map()
  if (!existsSync(f)) return out
  for (const linea of readFileSync(f, 'utf8').split('\n').slice(1)) {
    const [t, usuario, estado, n] = linea.split(';')
    if (!usuario || !['app_user', 'app_admin'].includes(usuario)) continue
    const v = Math.floor(Number(t) / ventana) * ventana
    const acc = out.get(v) ?? { activas: 0, total: 0, muestras: new Set() }
    acc.total += Number(n)
    if (estado === 'active') acc.activas += Number(n)
    acc.muestras.add(t)
    out.set(v, acc)
  }
  return out
}

const cubos = await leerK6()
const stats = leerStats()
const conex = leerConexiones()
const fmt = (x) => (x === null ? '–' : x >= 100 ? String(Math.round(x)) : x.toFixed(1))
const st = (t, s, campo) => {
  const a = stats.get(`${t}|${s}`)
  return a ? fmt(a[campo] / a.n) : '–'
}
const tiempos = [...cubos.keys()].sort((a, b) => a - b)
const t0 = tiempos[0] ?? 0
console.log(`Ventanas de ${ventana} s · ${dir}\n`)
console.log('| t (s) | RPS | errores | p50 | p95 | p99 | CPU api % | CPU db % | CPU web % | RAM api MiB | RAM db MiB | conexiones app (activas) |')
console.log('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
for (const t of tiempos) {
  const b = cubos.get(t)
  const c = conex.get(t)
  const n = c ? c.muestras.size : 1
  console.log(
    `| ${t - t0} | ${fmt(b.total / ventana)} | ${b.total ? ((100 * b.fallos) / b.total).toFixed(1) : '0.0'} % | ${fmt(pct(b.dur, 50))} | ${fmt(pct(b.dur, 95))} | ${fmt(pct(b.dur, 99))} | ${st(t, 'api', 'cpu')} | ${st(t, 'db', 'cpu')} | ${st(t, 'web', 'cpu')} | ${st(t, 'api', 'mem')} | ${st(t, 'db', 'mem')} | ${c ? `${fmt(c.total / n)} (${fmt(c.activas / n)})` : '–'} |`,
  )
}
