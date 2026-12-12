// (b) Personal de las inmobiliarias en el panel. Cada VU es un asesor con su propia
// sesión: entra una vez (argon2id) y trabaja en ciclos (dashboard → leads → ficha del lead →
// conversación; a veces tablero, propiedades, búsqueda y calendario), con pausas de persona.
// 30 % de los VUs son de la inmobiliaria grande (carga-001: 40 usuarios); el resto, de las
// medianas (4 usuarios cada una). Solo lectura: no cambia los datos de la base de carga.
// Parámetros (-e): VUS (20), SUBIDA (1m), DURACION (3m), PAUSA (1).
import { check } from 'k6'
import { Counter } from 'k6/metrics'
import { azar, datos, entrar, getPanel, ipDe, pausa, resumen, umbrales } from '../lib/comun.js'

const VUS = Number(__ENV.VUS || 20)
const PASSWORD = __ENV.CARGA_PASSWORD
const NOMBRES = [
  'auth_login', 'auth_session', 'dashboard_stats', 'escalaciones_abiertas', 'leads_lista',
  'leads_busqueda', 'leads_tablero', 'lead_ficha', 'lead_conversaciones', 'mensajes',
  'propiedades_lista', 'propiedades_busqueda', 'citas_calendario',
]
const sinSesion = new Counter('estado_login_fallido')
const limitados = new Counter('estado_429')

export const options = {
  scenarios: {
    asesores: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: __ENV.SUBIDA || '1m', target: VUS },
        { duration: __ENV.DURACION || '3m', target: VUS },
        { duration: '20s', target: 0 },
      ],
      gracefulRampDown: '20s',
    },
  },
  thresholds: umbrales(NOMBRES),
}

function usuarioDe(vu) {
  if (vu % 10 < 3) {
    const k = 1 + (Math.floor(vu / 10) * 3 + (vu % 10)) % 40
    return `u${k}@carga-001.test`
  }
  const i = vu - 1
  const t = 2 + (i % 199)
  const k = 1 + (Math.floor(i / 199) % 4)
  return `u${k}@carga-${String(t).padStart(3, '0')}.test`
}

let sesion = null

const contar = (r) => {
  if (r.status === 429) limitados.add(1)
  return r
}

export default function () {
  if (!sesion) {
    const ip = ipDe(60000 + __VU)
    const cookie = entrar(usuarioDe(__VU), PASSWORD, ip)
    if (!cookie) {
      sinSesion.add(1)
      pausa(5, 10)
      return
    }
    sesion = { ip, cookie }
    pausa(1, 2)
  }
  const s = sesion
  contar(getPanel('/api/auth/get-session', 'auth_session', s))
  contar(getPanel('/api/v1/dashboard/stats', 'dashboard_stats', s))
  contar(getPanel('/api/v1/escalations?status=open,in_progress&sort=priority&order=desc&pageSize=5', 'escalaciones_abiertas', s))
  pausa(3, 8)

  const lista = contar(getPanel(`/api/v1/leads?page=${Math.random() < 0.8 ? 1 : 2 + Math.floor(Math.random() * 20)}&pageSize=20`, 'leads_lista', s))
  check(lista, { 'leads 200': (r) => r.status === 200 })
  const leads = datos(lista)?.items || []
  pausa(2, 6)

  for (let i = 0; i < 1 + Math.floor(Math.random() * 3) && leads.length; i++) {
    const lead = azar(leads)
    contar(getPanel(`/api/v1/leads/${lead.id}`, 'lead_ficha', s))
    const convs = datos(contar(getPanel(`/api/v1/leads/${lead.id}/conversations`, 'lead_conversaciones', s)))
    const conv = Array.isArray(convs) ? convs[0] : (convs?.items || [])[0]
    if (conv) contar(getPanel(`/api/v1/conversations/${conv.id}/messages?limit=30`, 'mensajes', s))
    pausa(5, 15)
  }

  const x = Math.random()
  if (x < 0.25) {
    contar(getPanel('/api/v1/leads/board?perColumn=50', 'leads_tablero', s))
  } else if (x < 0.45) {
    contar(getPanel('/api/v1/properties?page=1&pageSize=20', 'propiedades_lista', s))
  } else if (x < 0.6) {
    contar(getPanel(`/api/v1/leads?search=${azar(['maria', 'carlos', '300', 'gomez', 'andrea'])}&page=1&pageSize=20`, 'leads_busqueda', s))
  } else if (x < 0.7) {
    contar(getPanel(`/api/v1/properties?search=${azar(['apartamento', 'poblado', 'casa'])}&page=1&pageSize=20`, 'propiedades_busqueda', s))
  } else if (x < 0.85) {
    const desde = new Date(Date.now() - 7 * 86400000).toISOString()
    const hasta = new Date(Date.now() + 28 * 86400000).toISOString()
    contar(getPanel(`/api/v1/appointments/calendar?from=${desde}&to=${hasta}`, 'citas_calendario', s))
  }
  pausa(5, 15)
}

export const handleSummary = resumen
