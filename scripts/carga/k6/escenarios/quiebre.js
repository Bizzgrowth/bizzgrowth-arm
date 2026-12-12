// (d) Rampa hasta el punto de quiebre. Modelo ABIERTO: las peticiones llegan a un ritmo
// fijo que sube sin esperar a que el servidor responda (así se ve de verdad cuándo se satura: la
// cola crece y la latencia se dispara). Mezcla de lo que piden los visitantes del portal (lo que
// más tráfico tendrá): listados con filtros, búsqueda por texto, inicio, ficha, documento SEO y
// fotos. Cada petición con una IP distinta (como visitantes distintos).
// Se detiene sola cuando la latencia p95 pasa de LIMITE_P95_MS o los errores del 5 %.
// Parámetros (-e): DESDE (RPS inicial, 5), HASTA (RPS final, 300), RAMPA (6m), LIMITE_P95_MS (2000).
import http from 'k6/http'
import { azar, BUSQUEDAS, CIUDADES, datos, get, ipDe, resumen, umbrales } from '../lib/comun.js'

const DESDE = Number(__ENV.DESDE || 5)
const HASTA = Number(__ENV.HASTA || 300)
const LIMITE = Number(__ENV.LIMITE_P95_MS || 2000)
const NOMBRES = ['q_listado', 'q_busqueda', 'q_highlights', 'q_ficha', 'q_doc_seo', 'q_foto', 'q_portal']

const umbral = umbrales(NOMBRES)
umbral.http_req_duration = [{ threshold: `p(95)<${LIMITE}`, abortOnFail: true, delayAbortEval: '30s' }]
umbral.http_req_failed = [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '30s' }]

export const options = {
  scenarios: {
    rampa: {
      executor: 'ramping-arrival-rate',
      startRate: DESDE,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: Number(__ENV.MAX_VUS || 1500),
      stages: [{ duration: __ENV.RAMPA || '6m', target: HASTA }],
    },
  },
  thresholds: umbral,
}

export function setup() {
  const items = []
  for (const op of ['sale', 'rent']) {
    for (let p = 1; p <= 4; p++) {
      const d = datos(get(`/api/public/portal/properties?operationType=${op}&page=${p}&pageSize=48`, 'setup', ipDe(7)))
      for (const it of d?.items || []) items.push({ id: it.id, slug: it.tenant.slug, images: (it.images || []).filter((u) => u.startsWith('/media/')) })
    }
  }
  return { items, fotos: items.flatMap((i) => i.images).slice(0, 2000) }
}

export default function (ctx) {
  const ip = ipDe(Math.floor(Math.random() * 120000))
  const x = Math.random()
  if (x < 0.3) {
    const q = [`operationType=${azar(['sale', 'rent'])}`, `city=${encodeURIComponent(azar(CIUDADES))}`]
    if (Math.random() < 0.4) q.push(`bedroomsMin=${1 + Math.floor(Math.random() * 3)}`)
    q.push(`page=${1 + Math.floor(Math.random() * 3)}`, 'pageSize=12')
    get(`/api/public/portal/properties?${q.join('&')}`, 'q_listado', ip)
  } else if (x < 0.4) {
    get(`/api/public/portal/properties?search=${encodeURIComponent(azar(BUSQUEDAS))}&page=1&pageSize=12`, 'q_busqueda', ip)
  } else if (x < 0.52) {
    get('/api/public/portal/highlights', 'q_highlights', ip)
  } else if (x < 0.7 && ctx.items.length) {
    const it = azar(ctx.items)
    get(`/api/public/catalog/${it.slug}/properties/${it.id}`, 'q_ficha', ip)
  } else if (x < 0.75 && ctx.items.length) {
    const it = azar(ctx.items)
    get(`/p/${it.slug}/propiedades/${it.id}`, 'q_doc_seo', ip)
  } else if (x < 0.95 && ctx.fotos.length) {
    get(azar(ctx.fotos), 'q_foto', ip, { Accept: 'image/webp' })
  } else {
    http.get(`${__ENV.BASE_URL || 'http://web:8080'}/`, { headers: { 'X-Forwarded-For': ip }, tags: { name: 'q_portal' } })
  }
}

export const handleSummary = resumen
