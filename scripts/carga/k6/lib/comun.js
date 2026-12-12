// Utilidades compartidas por los escenarios k6. Solo para el stack LOCAL inmo-carga
// (stack.sh correr): BASE_URL = Caddy de ese stack en la red de Docker.
import { md5 } from 'k6/crypto'
import http from 'k6/http'
import { sleep } from 'k6'

export const BASE = __ENV.BASE_URL || 'http://web:8080'
export const ORIGEN = __ENV.ORIGEN || 'http://localhost:18190'
export const SIMULADO = __ENV.SIMULADO_URL || 'http://evolution-simulado:8080'
/** Inmobiliarias de la base de carga (generar.ts): la 1 es la grande. */
export const INMOBILIARIAS = Number(__ENV.INMOBILIARIAS || 200)
/** Factor de las pausas entre pasos (1 = ritmo de una persona; 0 = sin pausas). */
const PAUSA = Number(__ENV.PAUSA ?? 1)

export const CIUDADES = ['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Cartagena', 'Bucaramanga']
export const BUSQUEDAS = ['poblado', 'chapinero', 'apartamento', 'casa campestre', 'laureles', 'piscina', 'norte', 'centro']

export const azar = (arr) => arr[Math.floor(Math.random() * arr.length)]
export const entre = (a, b) => a + Math.random() * (b - a)
export const pausa = (a, b) => {
  if (PAUSA > 0) sleep(entre(a, b) * PAUSA)
}

/**
 * IP del visitante simulado (rango de pruebas RFC 2544, 198.18.0.0/15: NO es privado, así que
 * Caddy la toma del X-Forwarded-For como la de un cliente real y el limitador por IP de la API
 * cuenta a cada visitante por separado, como en producción).
 */
export function ipDe(n) {
  const x = Math.abs(Math.floor(n)) % 130000
  return `198.${18 + Math.floor(x / 65025)}.${Math.floor((x % 65025) / 255)}.${(x % 255) + 1}`
}

/** Mismo id que `carga.uid` del SQL y `uuidDeMd5` de entorno.ts: md5 como uuid v4. */
export function uid(texto) {
  const h = md5(texto, 'hex')
  const variante = '89ab'[Number.parseInt(h.charAt(16), 16) % 4]
  const v = `${h.slice(0, 12)}4${h.slice(13, 16)}${variante}${h.slice(17)}`
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20)}`
}

export const slugDe = (t) => `carga-${String(t).padStart(3, '0')}`

/** Cabeceras de un navegador "visitante" con su IP. */
export function cabeceras(ip, extra = {}) {
  return { 'X-Forwarded-For': ip, 'Accept-Encoding': 'gzip, br', 'User-Agent': 'k6-carga', ...extra }
}

/** GET con nombre agrupado (la URL concreta no se usa como etiqueta: miles de valores). */
export function get(ruta, nombre, ip, extra = {}) {
  return http.get(`${BASE}${ruta}`, { headers: cabeceras(ip, extra), tags: { name: nombre } })
}

export const datos = (res) => {
  try {
    return res.json('data')
  } catch {
    return null
  }
}

/**
 * Inicio de sesión del panel (Better Auth). La cookie es `__Host-…; Secure` (producción) y k6 no
 * envía cookies Secure por http: se arma la cabecera Cookie a mano.
 */
export function entrar(email, password, ip) {
  const res = http.post(`${BASE}/api/auth/sign-in/email`, JSON.stringify({ email, password, rememberMe: true }), {
    headers: cabeceras(ip, { 'Content-Type': 'application/json', Origin: ORIGEN }),
    tags: { name: 'auth_login' },
    jar: null,
  })
  if (res.status !== 200) return null
  const partes = []
  for (const [nombre, valores] of Object.entries(res.cookies)) {
    if (valores.length) partes.push(`${nombre}=${valores[0].value}`)
  }
  return partes.length ? partes.join('; ') : null
}

/** GET autenticado del panel. */
export function getPanel(ruta, nombre, sesion) {
  return http.get(`${BASE}${ruta}`, {
    headers: cabeceras(sesion.ip, { Cookie: sesion.cookie }),
    tags: { name: nombre },
    jar: null,
  })
}

/**
 * Resumen propio: p50/p95/p99 por petición con nombre, errores y RPS, en Markdown
 * (/salida/resumen.md) y JSON completo (/salida/resumen-completo.json).
 */
export function resumen(data) {
  const m = data.metrics
  const filas = []
  for (const [clave, v] of Object.entries(m)) {
    const g = /^http_req_duration\{name:(.+)\}$/.exec(clave)
    if (!g || !v.values) continue
    const fallos = m[`http_req_failed{name:${g[1]}}`]
    filas.push({ n: g[1], v: v.values, f: fallos ? fallos.values.rate : null })
  }
  filas.sort((a, b) => a.n.localeCompare(b.n))
  const ms = (x) => (x === undefined || x === null ? '–' : x >= 100 ? Math.round(x) : x.toFixed(1))
  const dur = m.http_req_duration?.values ?? {}
  const total = m.http_reqs?.values ?? {}
  const err = m.http_req_failed?.values?.rate ?? 0
  const lineas = [
    `Peticiones: ${total.count ?? 0} · ${(total.rate ?? 0).toFixed(1)} RPS · errores ${(err * 100).toFixed(2)} %`,
    `Global (ms): p50 ${ms(dur.med)} · p95 ${ms(dur['p(95)'])} · p99 ${ms(dur['p(99)'])} · máx ${ms(dur.max)}`,
    `VUs máx: ${m.vus_max?.values?.max ?? '–'} · iteraciones: ${m.iterations?.values?.count ?? 0}`,
    '',
    '| Petición | p50 | p95 | p99 | máx | errores |',
    '|---|---:|---:|---:|---:|---:|',
    ...filas.map(
      (r) =>
        `| ${r.n} | ${ms(r.v.med)} | ${ms(r.v['p(95)'])} | ${ms(r.v['p(99)'])} | ${ms(r.v.max)} | ${r.f === null ? '–' : `${(r.f * 100).toFixed(2)} %`} |`,
    ),
  ]
  for (const [clave, v] of Object.entries(m)) {
    if (clave.startsWith('bot_') || clave.startsWith('estado_')) {
      lineas.push(`${clave}: ${JSON.stringify(v.values)}`)
    }
  }
  const texto = `${lineas.join('\n')}\n`
  return {
    stdout: texto,
    '/salida/resumen.md': texto,
    '/salida/resumen-completo.json': JSON.stringify(data, null, 1),
  }
}

/**
 * Umbrales "de etiqueta" (siempre se cumplen): k6 solo publica las métricas por `name` si hay un
 * umbral que las nombre. Los límites de verdad los evalúa el informe.
 */
export function umbrales(nombres) {
  const t = { http_req_failed: ['rate<1'] }
  for (const n of nombres) {
    t[`http_req_duration{name:${n}}`] = ['max>=0']
    t[`http_req_failed{name:${n}}`] = ['rate<=1']
  }
  return t
}
