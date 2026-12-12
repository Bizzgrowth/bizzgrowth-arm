// (a) Visitantes del portal público: cada VU es una persona que entra al portal, mira el
// inicio, busca con filtros, abre fichas y sus fotos. Mezcla (por visita):
//   - 30 % entra por un enlace compartido (/p/<slug>/propiedades/<id>, documento con SEO de la API)
//   - 60 % es visitante nuevo (descarga JS/CSS); el resto ya los tiene en caché
//   - 1–3 búsquedas (filtros aleatorios; 30 % con texto), 1–2 fichas, 20 % abre el mapa
//   - fotos: las de las tarjetas visibles (Caddy, sin Node) y las de cada ficha abierta
//   - escenario aparte `bots`: sitemap.xml y robots.txt a ritmo constante (buscadores)
// Parámetros (-e): VUS (50), SUBIDA (1m), DURACION (3m), PAUSA (1), BOTS_RPS (0.2).
import { check } from 'k6'
import http from 'k6/http'
import { Trend } from 'k6/metrics'
import {
  azar, BASE, BUSQUEDAS, CIUDADES, cabeceras, datos, get, ipDe, ORIGEN, pausa, resumen, umbrales,
} from '../lib/comun.js'

const VUS = Number(__ENV.VUS || 50)
const NOMBRES = [
  'doc_portal', 'doc_ficha_seo', 'asset', 'portal_highlights', 'auth_config', 'portal_listado',
  'portal_busqueda_texto', 'portal_mapa', 'ficha', 'ficha_vista', 'ficha_similares', 'foto', 'sitemap',
  'robots',
]
const visita = new Trend('estado_visita_ms', true)

export const options = {
  discardResponseBodies: false,
  scenarios: {
    visitantes: {
      executor: 'ramping-vus',
      exec: 'visitante',
      startVUs: 0,
      stages: [
        { duration: __ENV.SUBIDA || '1m', target: VUS },
        { duration: __ENV.DURACION || '3m', target: VUS },
        { duration: '20s', target: 0 },
      ],
      gracefulRampDown: '20s',
    },
    bots: {
      executor: 'constant-arrival-rate',
      exec: 'bot',
      rate: Math.max(1, Math.round(Number(__ENV.BOTS_RPS || 0.2) * 60)),
      timeUnit: '1m',
      duration: __ENV.DURACION_BOTS || '4m',
      preAllocatedVUs: 2,
      maxVUs: 10,
    },
  },
  thresholds: umbrales(NOMBRES),
}

export function setup() {
  const res = get('/', 'doc_portal', ipDe(1))
  const assets = [...new Set((res.body || '').match(/\/assets\/[A-Za-z0-9._-]+\.(?:js|css)/g) || [])]
  return { assets }
}

const fotos = (items, max) => {
  const urls = []
  for (const it of items || []) {
    for (const u of it.images || []) if (u.startsWith('/media/') && urls.length < max) urls.push(u)
  }
  return urls
}

function verFotos(urls, ip) {
  for (const u of urls) get(u, 'foto', ip, { Accept: 'image/avif,image/webp,*/*' })
}

function filtros() {
  const q = [`operationType=${Math.random() < 0.55 ? 'sale' : 'rent'}`]
  if (Math.random() < 0.7) q.push(`city=${encodeURIComponent(azar(CIUDADES))}`)
  if (Math.random() < 0.4) q.push(`bedroomsMin=${1 + Math.floor(Math.random() * 3)}`)
  if (Math.random() < 0.2) q.push('propertyType=apartment')
  if (Math.random() < 0.15) q.push('sort=recent')
  const pagina = Math.random() < 0.25 ? 2 + Math.floor(Math.random() * 3) : 1
  q.push(`page=${pagina}`, 'pageSize=12')
  return q.join('&')
}

function ficha(item, ip) {
  const slug = item.tenant?.slug
  if (!slug) return
  const r = get(`/api/public/catalog/${slug}/properties/${item.id}`, 'ficha', ip)
  check(r, { 'ficha 200': (x) => x.status === 200 })
  // La SPA cuenta la vista (P-1) en cada ficha abierta: escritura en la base.
  http.post(`${BASE}/api/public/catalog/${slug}/properties/${item.id}/view`, null, {
    headers: cabeceras(ip, { Origin: ORIGEN }),
    tags: { name: 'ficha_vista' },
  })
  get(`/api/public/catalog/${slug}/properties/${item.id}/similar`, 'ficha_similares', ip)
  const d = datos(r)
  verFotos((d?.images || []).filter((u) => u.startsWith('/media/')).slice(0, 4), ip)
}

export function visitante(ctx) {
  const t0 = Date.now()
  const ip = ipDe(__VU * 1000 + __ITER)
  const nuevo = Math.random() < 0.6
  let primero = null

  if (Math.random() < 0.3) {
    // Llega por un enlace compartido: el documento /p/* lo arma la API (SEO) y luego la SPA.
    const h = datos(get('/api/public/portal/highlights', 'portal_highlights', ip))
    primero = azar(h?.recent || h?.featured || [])
    if (primero) get(`/p/${primero.tenant.slug}/propiedades/${primero.id}`, 'doc_ficha_seo', ip)
  } else {
    const r = get('/', 'doc_portal', ip)
    check(r, { 'portal 200': (x) => x.status === 200 })
  }
  if (nuevo) for (const a of ctx.assets) get(a, 'asset', ip)
  get('/api/auth/config', 'auth_config', ip)

  if (primero) {
    ficha(primero, ip)
    pausa(4, 10)
  } else {
    const h = datos(get('/api/public/portal/highlights', 'portal_highlights', ip))
    verFotos(fotos([...(h?.featured || []), ...(h?.recent || [])], 8), ip)
    pausa(3, 8)
  }

  const busquedas = 1 + Math.floor(Math.random() * 3)
  for (let b = 0; b < busquedas; b++) {
    const conTexto = Math.random() < 0.3
    const q = conTexto ? `search=${encodeURIComponent(azar(BUSQUEDAS))}&page=1&pageSize=12` : filtros()
    const r = get(`/api/public/portal/properties?${q}`, conTexto ? 'portal_busqueda_texto' : 'portal_listado', ip)
    check(r, { 'listado 200': (x) => x.status === 200 })
    const items = datos(r)?.items || []
    verFotos(fotos(items, 6), ip)
    pausa(3, 8)
    if (Math.random() < 0.2) {
      get(`/api/public/portal/map?${q.replace(/&?page(Size)?=\d+/g, '')}`, 'portal_mapa', ip)
      pausa(2, 5)
    }
    if (items.length) {
      const fichas = Math.random() < 0.5 ? 1 : 2
      for (let f = 0; f < fichas; f++) {
        ficha(azar(items), ip)
        pausa(5, 15)
      }
    }
  }
  visita.add(Date.now() - t0)
  pausa(5, 20)
}

export function bot() {
  const ip = ipDe(120000 + Math.floor(Math.random() * 50))
  const sitemap = Math.random() < 0.8
  get(sitemap ? '/sitemap.xml' : '/robots.txt', sitemap ? 'sitemap' : 'robots', ip)
}

export const handleSummary = resumen
