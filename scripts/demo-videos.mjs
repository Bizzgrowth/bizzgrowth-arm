#!/usr/bin/env node
/**
 * Videos de ejemplo para las propiedades del seed.
 *
 * Los clips son de Mixkit ("Mixkit Stock Video Free License": uso comercial gratis, sin
 * atribución, pero PROHIBIDO redistribuirlos como archivos sueltos). Por eso NO se guardan en
 * git: este script los descarga del CDN de Mixkit a `.cache/demo-videos/` y los sube por la API
 * real (mismo flujo que un usuario: subida → procesamiento en el servicio `media` → asignación
 * a la propiedad). Es idempotente: reemplaza los videos de cada propiedad indicada.
 * Créditos y licencia: `docs/datos-demo/VIDEOS.md`.
 *
 * Uso (con el stack de desarrollo arriba y el seed cargado):
 *   npm run dev:demo-videos
 * Variables opcionales: API_URL (http://127.0.0.1:4100), APP_ORIGIN (http://127.0.0.1:5180).
 */
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = path.join(ROOT, '.cache', 'demo-videos')
const API = process.env.API_URL ?? 'http://127.0.0.1:4100'
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:5180'
const UA = 'BizzgrowthARM-demo-seed/1.0'

/** Clip de Mixkit: id del CDN, tamaño esperado (verificación) y nombre local. */
const CLIPS = {
  loft: { id: 3091, bytes: 3523178, file: 'oficina-loft-madera-recorrido.mp4' },
  terraza: { id: 4029, bytes: 14745486, file: 'habitacion-con-terraza-vista-ciudad.mp4' },
  minimalista: { id: 4488, bytes: 7513347, file: 'habitacion-minimalista-moderna.mp4' },
  blanca: { id: 4046, bytes: 2348569, file: 'habitacion-blanca-lujosa.mp4' },
  piscinaLujo: { id: 4045, bytes: 3894406, file: 'piscina-de-lujo-detalle.mp4' },
  piscinaPalmeras: { id: 6837, bytes: 5783570, file: 'piscina-azul-con-palmeras.mp4' },
  casaJardin: { id: 47286, bytes: 5643902, file: 'casa-con-jardin-y-piscina.mp4' },
  dronCampestre: { id: 8603, bytes: 15565493, file: 'casa-campestre-dron.mp4' },
  fachada: { id: 254, bytes: 5994698, file: 'edificio-apartamentos-fachada.mp4' },
  boutique: { id: 4047, bytes: 3886003, file: 'habitacion-boutique-con-terraza.mp4' },
}

/** Propiedades del seed (por código) y sus videos. */
const PLAN = [
  {
    email: 'admin@andina-propiedades.test',
    password: 'Admin123!Dev',
    properties: {
      'PROP-00001': ['terraza', 'fachada'],
      'PROP-00002': ['dronCampestre', 'casaJardin'],
      'PROP-00003': ['loft'],
      'PROP-00008': ['minimalista', 'piscinaLujo'],
      'PROP-00009': ['piscinaPalmeras'],
    },
  },
  {
    email: 'admin@caribe-hogar.test',
    password: 'Admin123!Dev',
    properties: {
      'PROP-00001': ['boutique', 'blanca'],
      'PROP-00005': ['casaJardin'],
      'PROP-00010': ['piscinaPalmeras'],
    },
  },
]

const log = (msg) => console.log(`[videos-demo] ${msg}`)

async function download(clip) {
  mkdirSync(CACHE, { recursive: true })
  const dest = path.join(CACHE, clip.file)
  if (existsSync(dest) && statSync(dest).size === clip.bytes) return dest
  const url = `https://assets.mixkit.co/videos/${clip.id}/${clip.id}-720.mp4`
  log(`descargando ${clip.file}…`)
  const res = await fetch(url, { headers: { 'user-agent': UA } })
  if (!res.ok || !res.body) throw new Error(`descarga ${url} → HTTP ${res.status}`)
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest))
  const size = statSync(dest).size
  if (size !== clip.bytes) throw new Error(`${clip.file}: tamaño ${size} ≠ ${clip.bytes} esperado`)
  return dest
}

async function login(email, password) {
  const res = await fetch(`${API}/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) throw new Error(`login ${email} → HTTP ${res.status}: ${await res.text()}`)
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  return (pathname, init = {}) =>
    fetch(`${API}${pathname}`, {
      ...init,
      headers: { origin: ORIGIN, cookie, ...(init.headers ?? {}) },
    }).then(async (r) => {
      const body = await r.json().catch(() => null)
      if (!r.ok || body?.success === false) {
        throw new Error(`${init.method ?? 'GET'} ${pathname} → HTTP ${r.status}: ${JSON.stringify(body?.error ?? body)}`)
      }
      return body.data
    })
}

async function uploadVideo(call, file) {
  const form = new FormData()
  form.append('kind', 'video')
  form.append('file', new File([await readFile(file)], path.basename(file), { type: 'video/mp4' }))
  const result = await call('/v1/properties/media', { method: 'POST', body: form })
  const id = result.media?.id
  if (!id) return result.url
  // Espera al servicio `media` (H.264 ≤ 1080p, póster, versión para WhatsApp).
  const started = Date.now()
  while (Date.now() - started < 10 * 60_000) {
    const [media] = await call(`/v1/properties/media?ids=${id}`)
    if (media?.status === 'ready') return media.url ?? result.url
    if (media?.status === 'failed') throw new Error(`procesamiento falló: ${media.error ?? 'sin detalle'}`)
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error(`tiempo agotado procesando ${path.basename(file)}`)
}

async function main() {
  const files = {}
  for (const [key, clip] of Object.entries(CLIPS)) files[key] = await download(clip)
  for (const tenant of PLAN) {
    const call = await login(tenant.email, tenant.password)
    const page = await call('/v1/properties?pageSize=100')
    const byCode = new Map(page.items.map((p) => [p.propertyCode, p]))
    for (const [code, clips] of Object.entries(tenant.properties)) {
      const property = byCode.get(code)
      if (!property) {
        log(`${tenant.email}: no existe ${code}, se omite`)
        continue
      }
      const urls = []
      for (const key of clips) urls.push(await uploadVideo(call, files[key]))
      await call(`/v1/properties/${property.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ videos: urls }),
      })
      log(`${code} «${property.title}»: ${urls.length} video(s)`)
    }
  }
  log('listo')
}

main().catch((err) => {
  console.error(`[videos-demo] ERROR: ${err.message}`)
  process.exit(1)
})
