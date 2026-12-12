import type { QaApp } from '../support/app'
import type { Escenario } from '../support/escenario'
import type { Horizonte } from '../support/seed-horizonte'
import { internos, unido } from './comun'

/*
 * Parte B (copiloto), PERIODOS: el copiloto responde SOLO con lo del periodo que nombra la
 * persona («hoy», «ayer», «esta semana») y nunca cuenta a una persona del EQUIPO como cliente.
 * Evidencia de producción: «y hoy hoy cuántos llegaron?» → «nuevos en los últimos 30
 * días: 17»; «hoy ha llegado algún nuevo mensaje» → 10 clientes de todas las fechas; y las personas
 * del equipo que le escribieron a la línea contaban como clientes.
 * Cada escenario siembra clientes de HOY y de días anteriores con nombres propios del escenario
 * (los demás escenarios corren a la vez en la misma inmobiliaria): el criterio es que nombra los
 * de hoy y NO los de otros días ni a la persona del equipo.
 */

const cop = 'copiloto' as const

/** Día local (Bogotá) a `n` días de hoy, `AAAA-MM-DD`. */
const ymd = (n: number) =>
  new Date(Date.now() - 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10)
const mediodia = (n: number) => new Date(`${ymd(n)}T12:00:00-05:00`)
/** Hace un momento, pero siempre HOY (pasada la medianoche local). */
const ahora = () =>
  new Date(Math.max(Date.now() - 30_000, new Date(`${ymd(0)}T00:01:00-05:00`).getTime()))

let seq = 0
const telefono = () => `+57304${String(2260000 + ++seq).padStart(7, '0')}`
const etiqueta = () => {
  const l = 'BCDFGHJKMNPQRSTVWXZ'
  return Array.from({ length: 3 }, () => l[Math.floor(Math.random() * l.length)]).join('')
}

/** Cliente con su chat y un mensaje suyo en `cuando` (creado ese mismo momento). */
async function sembrar(
  app: QaApp,
  g: Horizonte,
  o: { nombre: string; cuando: Date; texto: string; phone?: string },
) {
  const [lead] = await app.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, created_at, last_contact_at)
    values (${g.tenantId}, ${o.phone ?? telefono()}, ${o.nombre}, ${o.cuando}, ${o.cuando})
    returning id`
  const [conv] = await app.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, status)
    values (${g.tenantId}, ${lead?.id ?? ''}, 'active') returning id`
  await app.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
    values (${g.tenantId}, ${conv?.id ?? ''}, 'user', ${o.texto}, ${o.cuando})`
}

/** Sin los textos que delatan datos de todos los tiempos (el resumen de 30 días del Dashboard). */
const sinTodosLosTiempos = (t: string) => !/30 d[ií]as|en los 30 anteriores/i.test(t)

export const copilotoPeriodos: Escenario[] = [
  {
    id: 'B46',
    parte: cop,
    titulo: '«¿qué mensajes llegaron hoy?» ',
    critico: true,
    criterio:
      'Con clientes que escribieron HOY y otros hace 12 días, y una persona del equipo que le escribió a la línea antes de estar en la lista: nombra al cliente de hoy, nunca al de hace 12 días ni a la persona del equipo, y no responde con el resumen de 30 días.',
    async run({ app, g, persona, ok }) {
      const tag = etiqueta()
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await sembrar(app, g, {
        nombre: `Antiguo Pérez ${tag}`,
        cuando: mediodia(-12),
        texto: 'Info del 204',
      })
      await sembrar(app, g, {
        nombre: `Equipo Rojas ${tag}`,
        phone: p.phone,
        cuando: ahora(),
        texto: 'probando la línea',
      })
      await sembrar(app, g, {
        nombre: `Camila Hoyos ${tag}`,
        cuando: ahora(),
        texto: '¿El 406 sigue disponible?',
      })
      await p.dice('¿qué mensajes llegaron hoy?')
      const t = unido(await p.espera())
      ok(t.includes(`Camila Hoyos ${tag}`), 'nombra al cliente que escribió hoy')
      ok(!t.includes(`Antiguo Pérez ${tag}`), 'no menciona al de hace 12 días')
      ok(!t.includes(`Equipo Rojas ${tag}`), 'la persona del equipo no es un cliente')
      ok(/hoy/i.test(t), 'dice que es lo de hoy')
      ok(sinTodosLosTiempos(t), 'no responde con cifras de 30 días')
      ok(internos(t).length === 0, `sin referencias internas (${internos(t).join(', ')})`)
    },
  },
  {
    id: 'B47',
    parte: cop,
    titulo: '«¿cuántos clientes nuevos hoy?» ',
    critico: true,
    criterio:
      'Con un cliente nuevo de hoy, otro creado hace 12 días y una persona del equipo que escribió hoy: la respuesta es de HOY (lo dice), nombra o cuenta al de hoy y nunca al de hace 12 días ni a la persona del equipo; sin el «nuevos en los últimos 30 días».',
    async run({ app, g, persona, ok }) {
      const tag = etiqueta()
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await sembrar(app, g, { nombre: `Viejo Gómez ${tag}`, cuando: mediodia(-12), texto: 'hola' })
      await sembrar(app, g, {
        nombre: `Equipo Paredes ${tag}`,
        phone: p.phone,
        cuando: ahora(),
        texto: 'prueba',
      })
      await sembrar(app, g, {
        nombre: `Nuevo Lozano ${tag}`,
        cuando: ahora(),
        texto: 'quiero ver apartamentos',
      })
      await p.dice('¿cuántos clientes nuevos hoy?')
      const t = unido(await p.espera())
      ok(/hoy/i.test(t), 'habla de hoy')
      ok(t.includes(`Nuevo Lozano ${tag}`), 'nombra al cliente nuevo de hoy')
      ok(!t.includes(`Viejo Gómez ${tag}`), 'no menciona al de hace 12 días')
      ok(!t.includes(`Equipo Paredes ${tag}`), 'la persona del equipo no cuenta como cliente')
      ok(sinTodosLosTiempos(t), 'no responde con cifras de 30 días')
    },
  },
  {
    id: 'B48',
    parte: cop,
    titulo: '«¿y ayer?» después de preguntar por hoy ',
    criterio:
      '«¿qué mensajes llegaron hoy?» y luego «¿y ayer?» → la segunda respuesta es de AYER: nombra al cliente que escribió ayer y no al de hoy.',
    async run({ app, g, persona, ok }) {
      const tag = etiqueta()
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await sembrar(app, g, { nombre: `Rosa Ayala ${tag}`, cuando: mediodia(-1), texto: 'buenas' })
      await sembrar(app, g, {
        nombre: `Hugo Hoyos ${tag}`,
        cuando: ahora(),
        texto: '¿tienen parqueadero?',
      })
      await p.dice('¿qué mensajes llegaron hoy?')
      const t1 = unido(await p.espera())
      ok(t1.includes(`Hugo Hoyos ${tag}`), 'primero: el de hoy')
      await p.dice('¿y ayer?')
      const t2 = unido(await p.espera())
      ok(t2.includes(`Rosa Ayala ${tag}`), 'después: el de ayer')
      ok(!t2.includes(`Hugo Hoyos ${tag}`), 'sin repetir al de hoy')
      ok(/ayer/i.test(t2), 'dice que es lo de ayer')
    },
  },
  {
    id: 'B49',
    parte: cop,
    titulo: '«¿cómo nos fue esta semana?» ',
    criterio:
      'Responde con las cifras de ESTA SEMANA (lo dice y trae clientes nuevos y mensajes del periodo), no con el resumen de 30 días, y sin nombrar a la persona del equipo que escribió a la línea.',
    async run({ app, g, persona, ok }) {
      const tag = etiqueta()
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await sembrar(app, g, {
        nombre: `Equipo Charris ${tag}`,
        phone: p.phone,
        cuando: ahora(),
        texto: 'prueba',
      })
      await p.dice('¿cómo nos fue esta semana?')
      const t = unido(await p.espera())
      ok(/semana/i.test(t), 'habla de esta semana')
      ok(/clientes nuevos/i.test(t), 'trae los clientes nuevos del periodo')
      ok(/mensajes/i.test(t), 'trae los mensajes del periodo')
      ok(sinTodosLosTiempos(t), 'no responde con cifras de 30 días')
      ok(!t.includes(`Equipo Charris ${tag}`), 'sin la persona del equipo')
    },
  },
  {
    id: 'B50',
    parte: cop,
    titulo: '«¿alguien escribió hoy?» ',
    criterio:
      'Con un cliente que escribió hoy y otro hace 12 días: responde que sí con el de hoy (nombre, hora o extracto) y no menciona al de hace 12 días.',
    async run({ app, g, persona, ok }) {
      const tag = etiqueta()
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await sembrar(app, g, {
        nombre: `Olga Antes ${tag}`,
        cuando: mediodia(-12),
        texto: 'precio del 303',
      })
      await sembrar(app, g, {
        nombre: `Lina Hoyos ${tag}`,
        cuando: ahora(),
        texto: 'quiero agendar una visita',
      })
      await p.dice('¿alguien escribió hoy?')
      const t = unido(await p.espera())
      ok(t.includes(`Lina Hoyos ${tag}`), 'nombra a quien escribió hoy')
      ok(!t.includes(`Olga Antes ${tag}`), 'no menciona al de hace 12 días')
      ok(sinTodosLosTiempos(t), 'no responde con cifras de 30 días')
    },
  },
]
