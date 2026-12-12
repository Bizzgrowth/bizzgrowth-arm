// Evolution API SIMULADA para las pruebas de carga. Solo corre en el stack aislado
// `inmo-carga` (compose.carga.yaml), en la red `frontend`, sin puertos publicados.
//  - Responde como Evolution v2 a lo que usa la API (/message/sendText, /chat/sendPresence…).
//  - Mide la latencia de punta a punta del bot: el escenario de k6 marca `POST /marca?n=<número>`
//    justo antes de enviar el webhook; el primer `sendText` hacia ese número cierra la medición.
//  - `GET /stats` → {enviados, respondidos, pendientes, p50, p95, p99, max} (ms) y `POST /reset`.
// Sin dependencias (node:http). Nunca guarda el texto de los mensajes.
import { createServer } from 'node:http'

const marcas = new Map()
const latencias = []
let enviados = 0
let presencias = 0

const percentil = (arr, p) => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]
}

const leer = (req) =>
  new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => {
      raw += c
    })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        resolve({})
      }
    })
  })

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const ruta = url.pathname
  if (req.method === 'POST' && ruta === '/marca') {
    const n = (url.searchParams.get('n') ?? '').replace(/\D/g, '')
    if (n) marcas.set(n, Date.now())
    return json(res, 204, {})
  }
  if (req.method === 'GET' && ruta === '/stats') {
    return json(res, 200, {
      enviados,
      presencias,
      respondidos: latencias.length,
      pendientes: marcas.size,
      p50: percentil(latencias, 50),
      p95: percentil(latencias, 95),
      p99: percentil(latencias, 99),
      max: latencias.length ? Math.max(...latencias) : null,
    })
  }
  if (req.method === 'POST' && ruta === '/reset') {
    marcas.clear()
    latencias.length = 0
    enviados = 0
    presencias = 0
    return json(res, 204, {})
  }
  const body = req.method === 'POST' ? await leer(req) : {}
  if (ruta.startsWith('/message/send')) {
    enviados++
    const n = String(body.number ?? '').replace(/\D/g, '')
    const t0 = marcas.get(n)
    if (t0 !== undefined) {
      latencias.push(Date.now() - t0)
      marcas.delete(n)
    }
    return json(res, 201, { key: { id: `SIM${enviados}`, remoteJid: `${n}@s.whatsapp.net` } })
  }
  if (ruta.startsWith('/chat/sendPresence')) {
    presencias++
    return json(res, 201, {})
  }
  if (ruta.startsWith('/instance/connectionState')) {
    return json(res, 200, { instance: { state: 'open' } })
  }
  return json(res, 200, {})
}).listen(8080, '0.0.0.0')
