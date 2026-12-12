// Proxy de pruebas de carga entre la API y el servicio de IA SIMULADO: añade a
// `/agent/run` la latencia típica de un modelo real (Gemini flash-lite: 1–4 s por turno) para que
// la prueba mida la concurrencia real del bot (cuántos turnos esperan a la vez), sin coste.
// El agente simulado responde en milisegundos; sin esta espera, la prueba sería optimista.
// Solo en el stack aislado inmo-carga (compose.carga.yaml), red `privada`, sin puertos.
// LATENCIA_IA_MS (media, defecto 2500) ± 40 %. Sin dependencias (node:http).
import { request, createServer } from 'node:http'

const MEDIA = Number(process.env.LATENCIA_IA_MS ?? 2500)
const DESTINO = new URL(process.env.IA_DESTINO ?? 'http://ai:4200')
let enCurso = 0
let maximo = 0

createServer((req, res) => {
  if (req.url === '/__stats') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ enCurso, maximo }))
  }
  const espera = req.url?.startsWith('/agent/run') ? MEDIA * (0.6 + Math.random() * 0.8) : 0
  enCurso++
  maximo = Math.max(maximo, enCurso)
  const trozos = []
  req.on('data', (c) => trozos.push(c))
  req.on('end', () => {
    setTimeout(() => {
      const salida = request(
        { host: DESTINO.hostname, port: DESTINO.port, path: req.url, method: req.method, headers: req.headers },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers)
          r.pipe(res)
          r.on('end', () => enCurso--)
        },
      )
      salida.on('error', () => {
        enCurso--
        res.writeHead(502)
        res.end()
      })
      salida.end(Buffer.concat(trozos))
    }, espera)
  })
}).listen(4200, '0.0.0.0')
