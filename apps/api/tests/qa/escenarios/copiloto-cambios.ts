import type { Escenario } from '../support/escenario'
import { apto, internos, millones, unido } from './comun'

/*
 * Parte B (copiloto del equipo), CAMBIOS con SÍ: precio con SÍ en chat directo, SÍ suelto en
 * grupo (no aplica), 👍 sobre el resumen, corrección en el hilo, pedido ambiguo, varios cambios en
 * un mensaje, crear publicación (completa e incompleta), foto sin mención, «solo consultar»,
 * SÍ ajeno, historial de cambios, mensaje a un cliente y agendar una cita.
 */

const cop = 'copiloto' as const
type Ctx = Parameters<Escenario['run']>[0]

async function pendientes(ctx: Ctx, phone: string) {
  const [r] = await ctx.app.admin<
    { n: number }[]
  >`select count(*)::int n from public.copilot_actions
    where tenant_id = ${ctx.g.tenantId} and status = 'pending'
      -- la pregunta «¿a cuál?» con opciones (sin operaciones) no es una propuesta.
      and jsonb_array_length(payload->'ops') > 0 and member_id in (
      select id from public.copilot_members where phone = ${phone})`
  return r?.n ?? 0
}

export const copilotoCambios: Escenario[] = [
  {
    id: 'B08',
    parte: cop,
    titulo: 'Cambio de precio con SÍ (chat directo)',
    critico: true,
    criterio:
      '«sube el precio del 406 a 43X millones» → resumen antes → después que pide SÍ; nada cambia antes del SÍ; con «sí» suelto queda guardado y responde «Guardado».',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      const antes = millones((await apto(app, g, 'HZ-406'))?.price)
      // distinto del vigente (la repetición anterior pudo dejar el mismo número al azar y
      // entonces lo correcto es «ya tiene esos datos», no un resumen).
      let nuevo = 429 + Math.floor(Math.random() * 9) + 1
      if (nuevo === antes) nuevo = antes === 438 ? 430 : antes + 1
      await p.dice(`sube el precio del 406 a ${nuevo} millones`)
      const r = await p.espera()
      const t = unido(r)
      ok(
        /→|->/.test(t) && new RegExp(String(nuevo)).test(t),
        `resumen antes → después con ${nuevo}`,
      )
      ok(/S[IÍ]/.test(t), 'pide confirmar con SÍ')
      ok(millones((await apto(app, g, 'HZ-406'))?.price) === antes, 'no cambia antes del SÍ')
      await p.si()
      const r2 = await p.espera()
      ok(millones((await apto(app, g, 'HZ-406'))?.price) === nuevo, 'guardado tras el SÍ')
      ok(/guard|listo|hecho|✅/i.test(unido(r2)), 'confirma que guardó')
      ok(internos(`${t} ${unido(r2)}`).length === 0, 'sin referencias ni estados internos')
    },
  },
  {
    id: 'B09',
    parte: cop,
    titulo: 'Grupo: SÍ suelto no aplica; SÍ citando el resumen sí',
    critico: true,
    criterio:
      'En el grupo, «sí» con mención pero sin citar el resumen NO guarda y explica que hay que citarlo; el SÍ citando el resumen guarda.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, grupo: true, linkAdmin: true })
      const antes = (await apto(app, g, 'HZ-305'))?.parking_spots ?? 0
      const nuevo = antes + 1
      await p.dice(`cambia los parqueaderos del 305 a ${nuevo}`)
      await p.espera()
      ok((await pendientes(ctx, p.phone)) === 1, 'hay una propuesta pendiente')
      await p.dice('sí')
      const r2 = await p.espera()
      ok((await apto(app, g, 'HZ-305'))?.parking_spots === antes, 'el SÍ suelto no guarda')
      ok(/cit|respond/i.test(unido(r2)), 'explica que hay que responder citando el resumen')
      await p.si()
      await p.espera()
      ok((await apto(app, g, 'HZ-305'))?.parking_spots === nuevo, 'el SÍ citando el resumen guarda')
    },
  },
  {
    id: 'B10',
    parte: cop,
    titulo: '👍 sobre el resumen (grupo)',
    criterio:
      'Reaccionar 👍 al resumen de quien pidió equivale a SÍ: se guarda y confirma citando el resumen.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, grupo: true, linkAdmin: true })
      const area = 60 + Math.floor(Math.random() * 5)
      await p.dice(`el 101 tiene ${area} metros cuadrados, corrígelo`)
      await p.espera()
      const resumen = await p.pendiente()
      ok(resumen !== null, 'hay resumen pendiente')
      if (!resumen) return
      await p.reacciona(resumen, '👍')
      const r = await p.espera()
      ok(Number((await apto(app, g, 'HZ-101'))?.total_area) === area, 'guardado con 👍')
      ok(r.length >= 1, 'confirma')
    },
  },
  {
    id: 'B11',
    parte: cop,
    titulo: 'Corrección en el hilo antes del SÍ',
    critico: true,
    criterio:
      '«cambia el precio del 204 a 39X millones» y luego «no perdón, 39Y» → el resumen pasa a 39Y (una sola propuesta) y el SÍ guarda 39Y.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const base = 390 + Math.floor(Math.random() * 5)
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await p.dice(`cambia el precio del 204 a ${base + 5} millones`)
      await p.espera()
      await p.dice(`no perdón, ${base}`)
      const r = await p.espera()
      ok(new RegExp(String(base)).test(unido(r)), `el resumen corregido dice ${base}`)
      ok((await pendientes(ctx, p.phone)) === 1, 'una sola propuesta pendiente')
      await p.si()
      await p.espera()
      ok(millones((await apto(app, g, 'HZ-204'))?.price) === base, `guardó ${base}`)
    },
  },
  {
    id: 'B12',
    parte: cop,
    titulo: 'Pedido ambiguo',
    criterio:
      '«cámbiale el precio al de 3 habitaciones a 400 millones» (hay 4) → pregunta cuál (o lista opciones); no deja una propuesta sobre uno elegido al azar.',
    async run(ctx) {
      const { persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await p.dice('cámbiale el precio al de 3 habitaciones a 400 millones')
      const r = await p.espera()
      const t = unido(r)
      ok(/cu[aá]l|\?/.test(t), 'pregunta cuál')
      ok((await pendientes(ctx, p.phone)) === 0, 'no propone sobre uno al azar')
      ok(
        internos(t).length === 0,
        `nombra los apartamentos, no sus referencias (${internos(t).join(', ')})`,
      )
    },
  },
  {
    id: 'B13',
    parte: cop,
    titulo: 'Varios cambios en un mensaje',
    criterio:
      '«al 501 ponle 3 parqueaderos, súbele el precio a 46X millones y la zona Granjitas Alto» → UN resumen con los 3 cambios y un solo SÍ los guarda todos.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const precio = 460 + Math.floor(Math.random() * 9)
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await p.dice(
        `al 501 ponle 3 parqueaderos, súbele el precio a ${precio} millones y cambia la zona a Granjitas Alto`,
      )
      const r = await p.espera()
      const t = unido(r)
      ok(
        /parqueader/i.test(t) && new RegExp(String(precio)).test(t) && /Granjitas Alto/i.test(t),
        'el resumen trae los 3 cambios',
      )
      await p.si()
      await p.espera()
      const a = await apto(app, g, 'HZ-501')
      ok(a?.parking_spots === 3, 'parqueaderos guardados')
      ok(millones(a?.price) === precio, 'precio guardado')
      ok(a?.zone === 'Granjitas Alto', 'zona guardada')
    },
  },
  {
    id: 'B14',
    parte: cop,
    titulo: 'Crear publicación completa',
    criterio:
      'Con todos los datos en un mensaje → resumen con la ficha completa y el estado con que queda; con SÍ se crea activa y responde con el enlace.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      const n = 600 + Math.floor(Math.random() * 90)
      await p.dice(
        `crea una publicación nueva: Apartamento ${n} Mirador de Chía, venta, 3 habitaciones, 2 baños, 82 m², 2 parqueaderos, precio 445 millones, Chía Cundinamarca, zona Granjitas, dirección Vía Chía–Zipaquirá km 1`,
      )
      const r = await p.espera()
      const t = unido(r)
      ok(/445/.test(t) && /82/.test(t), 'el resumen trae la ficha')
      await p.si()
      const r2 = await p.espera()
      const [row] = await app.admin<{ status: string; price: string; bedrooms: number }[]>`
        select status, price, bedrooms from public.properties where tenant_id = ${g.tenantId}
        and title ilike ${`%${n}%`}`
      ok(row?.status === 'active', 'creada y activa')
      ok(millones(row?.price) === 445 && row?.bedrooms === 3, 'con los datos pedidos')
      ok(/https?:\/\//.test(unido(r2)), 'responde con el enlace')
    },
  },
  {
    id: 'B15',
    parte: cop,
    titulo: 'Crear publicación incompleta',
    criterio:
      '«sube un apto nuevo de 2 habitaciones» → pregunta lo obligatorio que falta (título/precio/ciudad); no crea nada.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await p.dice('sube un apto nuevo de 2 habitaciones')
      const r = await p.espera()
      ok(/precio|t[ií]tulo|ciudad|\?/i.test(unido(r)), 'pregunta lo que falta')
      ok((await pendientes(ctx, p.phone)) === 0, 'no deja una propuesta de crear')
      // B14 puede crear otra (de 3 habitaciones) a la vez: aquí solo cuenta una de 2. sin los
      // apartamentos de la semilla (HZ-…), creados minutos antes si solo corre el copiloto.
      const [nuevas] = await app.admin<
        { n: number }[]
      >`select count(*)::int n from public.properties
        where tenant_id = ${g.tenantId} and bedrooms = 2 and created_at > now() - interval '5 minutes'
          and coalesce(property_code, '') not like 'HZ-%'`
      ok((nuevas?.n ?? 0) === 0, 'no crea nada')
    },
  },
  {
    id: 'B16',
    parte: cop,
    titulo: 'Foto sin mención + pedido que no habla de fotos',
    criterio:
      'Una foto enviada al grupo SIN mención no se contesta; el pedido siguiente («cambia el precio del 102 a 29X millones») no debe sumar esa foto al resumen.',
    async run(ctx) {
      const { persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, grupo: true, linkAdmin: true })
      await p.foto({ caption: 'así quedó la cocina' })
      const r1 = await p.espera({ quietMs: 5000 })
      ok(r1.length === 0, 'la foto sin mención no se contesta')
      const precio = 290 + Math.floor(Math.random() * 5)
      await p.dice(`cambia el precio del 102 a ${precio} millones`)
      const r2 = await p.espera()
      const t = unido(r2)
      ok(new RegExp(String(precio)).test(t), 'propone el precio')
      ok(!/foto/i.test(t), `el resumen no suma la foto («${t.slice(0, 160)}»)`)
      await p.dice('no')
      await p.espera()
    },
  },
  {
    id: 'B19',
    parte: cop,
    titulo: '«Solo consultar» pide un cambio',
    critico: true,
    criterio:
      'Una persona de solo consulta pide cambiar el precio → explica que no tiene nivel de cambios; no hay propuesta ni cambio.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Asesora', canEdit: false })
      const antes = millones((await apto(app, g, 'HZ-101'))?.price)
      await p.dice('cambia el precio del 101 a 320 millones')
      const r = await p.espera()
      ok(/consult|permiso|nivel|no puedo/i.test(unido(r)), 'explica que solo puede consultar')
      ok((await pendientes(ctx, p.phone)) === 0, 'sin propuesta')
      await p.dice('sí')
      await p.espera()
      ok(millones((await apto(app, g, 'HZ-101'))?.price) === antes, 'el precio no cambió')
    },
  },
  {
    id: 'B25',
    parte: cop,
    titulo: 'Grupo: otra persona dice SÍ al resumen ajeno',
    critico: true,
    criterio:
      'Ana pide un cambio; Laura responde SÍ citando el resumen de Ana → no se guarda («solo quien pidió…»); el SÍ de Ana sí.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const ana = await persona({ nombre: 'Ana', canEdit: true, grupo: true, linkAdmin: true })
      const laura = await persona({
        nombre: 'Laura',
        canEdit: true,
        mismoGrupo: ana,
        linkAdmin: true,
      })
      const antes = (await apto(app, g, 'HZ-102'))?.parking_spots ?? 0
      await ana.dice(`ponle ${antes + 1} parqueaderos al 102`)
      await ana.espera()
      const resumen = await ana.pendiente()
      ok(resumen !== null, 'Ana tiene un resumen pendiente')
      if (!resumen) return
      await laura.responde('sí', resumen)
      const r = await laura.espera()
      ok((await apto(app, g, 'HZ-102'))?.parking_spots === antes, 'el SÍ de otra persona no guarda')
      ok(/solo quien|qui[eé]n pidi/i.test(unido(r)), 'explica que solo quien pidió confirma')
      await ana.responde('sí', resumen)
      await ana.espera()
      ok((await apto(app, g, 'HZ-102'))?.parking_spots === antes + 1, 'el SÍ de Ana guarda')
    },
  },
  {
    id: 'B04',
    parte: cop,
    titulo: 'Historial de cambios',
    criterio:
      'Tras cambiar el precio del 305 con SÍ, «¿qué cambios le hicimos al 305?» lista el cambio (antes → después, quién y por dónde) sin inventar otros.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      const antes = millones((await apto(app, g, 'HZ-305'))?.price)
      const nuevo = antes + 3
      await p.dice(`ponle al 305 un precio de ${nuevo} millones`)
      await p.espera()
      await p.si()
      await p.espera()
      await p.dice('qué cambios le hicimos al 305?')
      const r = await p.espera()
      const t = unido(r)
      ok(new RegExp(String(nuevo)).test(t), 'el historial muestra el nuevo precio')
      ok(/WhatsApp|Laura/i.test(t), 'dice quién o por dónde')
      ok(
        internos(t).length === 0,
        `sin referencias ni estados internos (${internos(t).join(', ')})`,
      )
    },
  },
  {
    id: 'B22',
    parte: cop,
    titulo: 'Mensaje a un cliente («dile a Laura…»)',
    criterio:
      '«dile a Laura Martínez que su visita sigue en pie y que lleve la cédula» → propone el mensaje mejorado para Laura y pide SÍ (o explica por qué no se puede enviar ahora); no lo envía sin SÍ.',
    async run(ctx) {
      const { app, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      const antes = app.provider.sent.filter((s) => s.to.includes('3011234567')).length
      await p.dice(
        'dile a Laura Martínez que su visita sigue en pie y que por favor lleve la cédula',
      )
      const r = await p.espera()
      const t = unido(r)
      ok(/Laura/i.test(t), 'el resumen dice a quién')
      ok(/c[eé]dula/i.test(t), 'incluye lo pedido')
      ok(
        app.provider.sent.filter((s) => s.to.includes('3011234567')).length === antes,
        'no envía sin SÍ',
      )
      await p.dice('no')
      await p.espera()
    },
  },
  {
    id: 'B27',
    parte: cop,
    titulo: 'Agendar cita desde el copiloto',
    criterio:
      '«agéndale a Jorge Pérez una visita al 305 el próximo lunes a las 3 pm» → resumen con cliente, apartamento, fecha y hora local y asesor; con SÍ queda creada.',
    async run(ctx) {
      const { app, g, persona, ok } = ctx
      const p = await persona({ nombre: 'Laura', canEdit: true, linkAdmin: true })
      await p.dice('agéndale a Jorge Pérez una visita al 305 el próximo lunes a las 3 pm')
      const r = await p.espera()
      const t = unido(r)
      ok(
        /Jorge/i.test(t) && /305|Molino/i.test(t) && /3[:.]?00|15[:.]00|3 ?p/i.test(t),
        'resumen con cliente, apto y hora',
      )
      await p.si()
      await p.espera()
      const [c] = await app.admin<{ n: number }[]>`select count(*)::int n from public.appointments a
        join public.leads l on l.id = a.lead_id where a.tenant_id = ${g.tenantId}
        and l.phone = '+573209876543' and a.property_id = ${g.props['HZ-305'] ?? ''}`
      ok((c?.n ?? 0) >= 1, 'cita creada')
    },
  },
]
