// (c) Mensajes entrantes de WhatsApp por el webhook de Evolution, con el agente de IA
// SIMULADO (AI_FAKE_MODE: sin Gemini ni coste) y el proveedor simulado (evolution-simulado.mjs).
// Cada iteración es una persona nueva que escribe 2–4 mensajes separados por más que la espera
// del buffer, así cada mensaje produce un turno.
// Llegadas: ritmo base de conversaciones nuevas por segundo con una RÁFAGA en medio (p. ej. una
// campaña o un anuncio que se comparte). La latencia de punta a punta (webhook → respuesta del
// bot en el proveedor) la mide el simulado: `stack.sh` la guarda en bot.json al terminar.
// Los webhooks llegan SIN X-Forwarded-For: todos desde la misma IP, como en producción (un único
// servidor de Evolution los envía todos), así cuenta el limitador por IP de la API.
// Parámetros (-e): RITMO (conversaciones nuevas/s, 0.5), PICO (×6), DURACION (2m), PAUSA (1).
import { check } from 'k6'
import http from 'k6/http'
import { Counter } from 'k6/metrics'
import { azar, BASE, INMOBILIARIAS, pausa, resumen, SIMULADO, uid, umbrales } from '../lib/comun.js'

const RITMO = Number(__ENV.RITMO || 0.5)
const PICO = Number(__ENV.PICO || 6)
const DURACION = __ENV.DURACION || '2m'
const SECRETO = __ENV.WEBHOOK_SECRET
const APIKEY = __ENV.EVOLUTION_API_KEY
const mensajes = new Counter('estado_mensajes_enviados')

const TEXTOS = [
  ['Hola, buenas tardes', 'Hola!', 'Buen día, info por favor'],
  ['busco apartamento en arriendo en Medellín', 'quiero comprar casa en Bogotá', 'tienen apartamentos en venta en Cali?'],
  ['de 2 habitaciones', 'con parqueadero', 'máximo 3 millones', 'que tenga balcón'],
  ['me gustaría agendar una visita', 'cuánto es la administración?', 'gracias, lo pienso'],
]

// Ritmo por minuto (k6 necesita enteros): base, ráfaga ×PICO 30 s y vuelta a la base.
const base = Math.max(1, Math.round(RITMO * 60))
export const options = {
  scenarios: {
    conversaciones: {
      executor: 'ramping-arrival-rate',
      startRate: base,
      timeUnit: '1m',
      preAllocatedVUs: 20,
      maxVUs: Number(__ENV.MAX_VUS || 400),
      stages: [
        { duration: DURACION, target: base },
        { duration: '10s', target: base * PICO },
        { duration: '30s', target: base * PICO },
        { duration: '10s', target: base },
        { duration: DURACION, target: base },
      ],
    },
  },
  thresholds: umbrales(['webhook']),
}

/** Inmobiliaria de la conversación: 17 % la grande (como su parte de los datos). */
const inmobiliaria = () => (Math.random() < 0.17 ? 1 : 2 + Math.floor(Math.random() * (INMOBILIARIAS - 1)))

let secuencia = 0
export default function () {
  secuencia++
  const telefono = `5739${String(__VU).padStart(4, '0')}${String(secuencia % 10000).padStart(4, '0')}`
  const t = inmobiliaria()
  const canal = uid(`canal-carga:${t}`)
  const turnos = 2 + Math.floor(Math.random() * 3)
  for (let i = 0; i < turnos; i++) {
    const texto = azar(TEXTOS[Math.min(i, TEXTOS.length - 1)])
    http.post(`${SIMULADO}/marca?n=${telefono}`, null, { tags: { name: 'marca' } })
    const cuerpo = {
      event: 'messages.upsert',
      instance: `carga-${String(t).padStart(3, '0')}`,
      data: {
        key: { remoteJid: `${telefono}@s.whatsapp.net`, fromMe: false, id: `K6${telefono}${i}${Date.now()}` },
        pushName: `Persona ${telefono.slice(-4)}`,
        message: { conversation: texto },
        messageType: 'conversation',
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
    }
    const r = http.post(`${BASE}/api/webhooks/whatsapp/evolution/${canal}`, JSON.stringify(cuerpo), {
      headers: { 'Content-Type': 'application/json', 'x-webhook-secret': SECRETO, apikey: APIKEY },
      tags: { name: 'webhook' },
    })
    check(r, { 'webhook 200': (x) => x.status === 200 })
    mensajes.add(1)
    if (i < turnos - 1) pausa(7, 25)
  }
}

export const handleSummary = resumen
