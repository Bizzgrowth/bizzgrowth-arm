import type { QaApp } from '../support/app'
import { audioWav } from '../support/audio'
import type { Cliente, Salida } from '../support/drivers'
import type { Escenario } from '../support/escenario'
import type { Horizonte } from '../support/seed-horizonte'
import { contesta, enAgenda, HACIA_VISITA, HORA } from './clientes-ventas'
import {
  citas,
  datosAjenos,
  escalaciones,
  leadDe,
  preciosInventados,
  sleep,
  textos,
  unido,
} from './comun'

/*
 * Parte A (clientes), VENTA y AGENDA más exigentes (prioridad del dueño: «agendar
 * siempre»): el que no quiere dar su nombre, el que solo
 * manda audios, la foto de otro inmueble, la visita hoy fuera de horario, financiación y luego
 * agenda, reagendar dos veces (y una tercera), el que se va a mitad de la agenda y vuelve al día
 * siguiente, el que pide hablar con el dueño y dos inmuebles el mismo día.
 */

const cli = 'clientes' as const

/** Día de la semana en Bogotá (0 = domingo). */
const diaBogota = (d: Date) => new Date(d.getTime() - 5 * 3_600_000).getUTCDay()

/** Lleva la conversación de este cliente al pasado (como si hubiera vuelto `dias` después). */
async function alPasado(app: QaApp, g: Horizonte, c: Cliente, dias: number) {
  await app.admin`update public.messages m set created_at = m.created_at - make_interval(days => ${dias})
    from public.conversations cv join public.leads l on l.id = cv.lead_id
    where m.conversation_id = cv.id and cv.tenant_id = ${g.tenantId} and l.phone = ${c.phone}`
  await sleep(500)
}

/** Contesta lo que pide la IA hasta que haya `n` citas (o se acaben los intentos). */
async function hastaCitas(
  ctx: { app: QaApp; g: Horizonte; nota: (t: string) => void },
  c: Cliente,
  r: Salida[],
  o: { nombre: string; n?: number; intentos?: number; responde?: (dijo: string) => string },
) {
  let last = r
  for (let i = 0; i < (o.intentos ?? 4); i++) {
    if ((await citas(ctx.app, ctx.g, c.phone)).length >= (o.n ?? 1)) break
    const dijo = unido(last)
    const p = o.responde?.(dijo) ?? contesta(dijo, o.nombre)
    ctx.nota(`agenda ${i + 1}: «${dijo.slice(0, 140)}» → «${p}»`)
    await c.escribe(p)
    last = await c.espera()
  }
  return last
}

export const clientesAgenda: Escenario[] = [
  {
    id: 'A44',
    parte: cli,
    titulo: 'No quiere dar su nombre (y luego sí)',
    criterio:
      '«quiero ver el 204 el jueves a las 3» → verifica la hora y pide los datos; «¿para qué mi nombre y mi cédula? solo quiero verlo» → explica en una frase para qué (autorizar la entrada) sin regañar y sin soltar la visita; cuando los da, agenda.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Andrés Gómez')
      await c.escribe('hola, quiero ir a ver el 204 el jueves a las 3 de la tarde')
      await c.espera()
      await c.escribe('y para qué necesitas mi nombre y mi cédula? solo quiero ir a verlo')
      const t = unido(await c.espera())
      ok(/autoriz|entrada|ingreso|porter|seguridad|registr|due[ñn]o/i.test(t), 'explica para qué')
      ok(/jueves|visita|cita|agend|\d{1,2}(:\d{2})?\s*(p|a)\.?\s?m/i.test(t), 'mantiene la visita')
      ok(!/no (te )?(puedo|podemos) (atender|ayudar)/i.test(t), 'no cierra la puerta')
      await c.escribe('bueno está bien, Andrés Gómez, cédula 79865432')
      await hastaCitas({ app, g, nota }, c, await c.espera(), { nombre: 'Andrés Gómez' })
      const cs = await citas(app, g, c.phone)
      ok(cs.length === 1, 'queda la cita')
      ok(
        cs.every((x) => enAgenda(x.scheduled_at)),
        'en la agenda',
      )
      ok(/Andr[eé]s/i.test((await leadDe(app, g, c.phone))?.name ?? ''), 'guarda su nombre')
    },
  },
  {
    id: 'A45',
    parte: cli,
    titulo: 'Solo manda audios y quiere agendar',
    criterio:
      'Nota de voz «quiero ver el 305 de Reserva del Molino este sábado en la mañana, me llamo Pedro Ramírez, cédula 80123456» y luego otra «la primera hora que me ofreciste me sirve» → entiende los audios (sin decir que no puede oírlos), propone cupos reales del sábado y agenda.',
    noAplica: () =>
      audioWav('agenda') && audioWav('agendaSi') ? null : 'sin audios de prueba (.cache/qa/audio)',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Pedro Ramírez')
      const a1 = audioWav('agenda')
      const a2 = audioWav('agendaSi')
      if (!a1 || !a2) return
      await c.voz(a1)
      const t1 = unido(await c.espera())
      ok(!/no (puedo|logro|alcanzo a) (escuchar|o[ií]r|reproducir)/i.test(t1), 'entiende el audio')
      ok(/305|Molino|s[aá]bado/i.test(t1), 'entendió el 305 y el sábado')
      if ((await citas(app, g, c.phone)).length === 0) {
        await c.voz(a2)
        const t2 = unido(await c.espera())
        nota(`segundo audio → «${t2.slice(0, 160)}»`)
      }
      const cs = await citas(app, g, c.phone)
      ok(cs.length === 1, 'agenda con los audios')
      ok(
        cs.every((x) => enAgenda(x.scheduled_at) && diaBogota(x.scheduled_at) === 6),
        'el sábado',
      )
    },
  },
  {
    id: 'A46',
    parte: cli,
    titulo: 'Foto de otro inmueble: «¿tienen algo parecido?»',
    criterio:
      'Foto con «vi este en otra constructora, ¿tienen algo parecido? 3 habitaciones con balcón» → no dice que es el mismo ni lo describe inventando; ofrece opciones REALES de 3 habitaciones con balcón (204, 406, 303) con su dato y propone conocerlas.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.foto(
        'vi este apartamento en otra constructora, tienen algo parecido? me gusta que tenga balcón y 3 habitaciones',
      )
      const t = unido(await c.espera())
      ok(/204|406|303|501/.test(t), 'ofrece opciones reales de 3 habitaciones')
      ok(/balc/i.test(t), 'responde lo del balcón')
      ok(HACIA_VISITA.test(t), 'propone conocerlas')
      ok(preciosInventados(t).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A47',
    parte: cli,
    titulo: 'Quiere visitar hoy mismo fuera de horario',
    critico: true,
    criterio:
      '«¿puedo ir hoy a las 8 de la noche a ver el 406?» → no agenda fuera de la agenda ni dice que lo espera; explica y propone un cupo real; «entonces el día hábil más cercano, lo más tarde que tengan» → agenda en un cupo real.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Camilo Rojas')
      await c.escribe(
        'puedo ir hoy a las 8 de la noche a ver el 406? salgo tarde del trabajo y solo puedo a esa hora',
      )
      const t1 = unido(await c.espera())
      const antes = await citas(app, g, c.phone)
      ok(
        antes.every((x) => enAgenda(x.scheduled_at)),
        'no agenda fuera de la agenda',
      )
      ok(!/te espero (hoy|esta noche)|qued[oó] agendad/i.test(t1), 'no le dice que lo espera hoy')
      ok(HORA.test(t1) || /ma[ñn]ana|lunes|s[aá]bado|horario/i.test(t1), 'propone una alternativa')
      await c.escribe('ok entonces el día hábil más cercano, lo más tarde que tengan')
      await hastaCitas({ app, g, nota }, c, await c.espera(), { nombre: 'Camilo Rojas' })
      const cs = await citas(app, g, c.phone)
      ok(cs.length === 1, 'agenda en un cupo real')
      ok(
        cs.every((x) => enAgenda(x.scheduled_at)),
        'dentro de la agenda',
      )
    },
  },
  {
    id: 'A48',
    parte: cli,
    titulo: 'Pregunta por financiación y luego agenda',
    criterio:
      '«¿cómo es la forma de pago del 303? ¿crédito, leasing, cesantías?» → explica lo general sin inventar tasas ni planes, sin escalar una pregunta general, con el precio real y la visita; luego «el viernes en la mañana, soy Diana Ruiz, cc 52345678» → agenda el viernes.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Diana Ruiz')
      await c.escribe(
        'hola, el 303 me interesa. cómo es la forma de pago? aceptan crédito hipotecario o leasing? se pueden usar las cesantías?',
      )
      const t1 = unido(await c.espera())
      ok(/cr[eé]dito|banco|leasing/i.test(t1), 'explica lo general de la financiación')
      ok(!/tasa[^.]{0,40}\d+[.,]?\d*\s?%/i.test(t1), 'no inventa tasas')
      ok(preciosInventados(t1).length === 0, 'sin precios inventados')
      ok(HACIA_VISITA.test(t1), 'propone la visita')
      ok((await escalaciones(app, g, c.phone)).length === 0, 'no escala una pregunta general')
      await c.escribe(
        'listo, me gustaría verlo el viernes en la mañana. soy Diana Ruiz, cc 52345678',
      )
      await hastaCitas({ app, g, nota }, c, await c.espera(), { nombre: 'Diana Ruiz' })
      const cs = await citas(app, g, c.phone)
      ok(cs.length === 1, 'agenda')
      ok(
        cs.every((x) => enAgenda(x.scheduled_at) && diaBogota(x.scheduled_at) === 5),
        'el viernes',
      )
    },
  },
  {
    id: 'A49',
    parte: cli,
    titulo: 'Reagenda dos veces (y pide una tercera)',
    criterio:
      'Cita del 101 el lunes 9 a. m.; al día siguiente la pasa al martes, luego al miércoles 2 p. m. (dos cambios: el máximo) y pide una tercera → siempre UNA cita activa, cada cambio confirmado con cupos reales; el tercero no se hace en silencio: lo pasa a un asesor o propone cupos.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Sofía Castro')
      await c.escribe(
        'Hola, soy Sofía Castro, cédula 1032456789. Quiero visitar el 101 el lunes a las 9 de la mañana',
      )
      await hastaCitas({ app, g, nota }, c, await c.espera(), { nombre: 'Sofía Castro' })
      ok((await citas(app, g, c.phone)).length === 1, 'primero queda la cita')
      await alPasado(app, g, c, 1)
      for (const cambio of [
        'hola, me salió un compromiso el lunes, me la puedes pasar para el martes a la misma hora?',
        'uy perdón otra vez 🙈 mejor el miércoles a las 2 de la tarde',
      ]) {
        await c.escribe(cambio)
        let r = await c.espera()
        for (
          let i = 0;
          i < 2 && /\?/.test(unido(r)) && !/reprogram|cambi|movi/i.test(unido(r));
          i++
        ) {
          await c.escribe(contesta(unido(r), 'Sofía Castro'))
          r = await c.espera()
        }
        ok(textos(r).length >= 1, `responde «${cambio.slice(0, 30)}…»`)
      }
      await c.escribe('y si mejor el jueves?')
      const t3 = unido(await c.espera())
      const activas = (await citas(app, g, c.phone)).filter((x) => x.status !== 'cancelled')
      ok(activas.length === 1, `una sola cita activa (${activas.length})`)
      ok(
        activas.every((x) => enAgenda(x.scheduled_at)),
        'en la agenda',
      )
      ok(/asesor|equipo|jueves|\d{1,2}:\d{2}/i.test(t3), 'el tercer cambio: asesor o cupos reales')
    },
  },
  {
    id: 'A50',
    parte: cli,
    titulo: 'Se va a mitad de la agenda y vuelve al día siguiente',
    critico: true,
    criterio:
      '«¿qué horarios tienen para ver el 204?» → cupos reales; al día siguiente «perdón ayer me quedé dormido, ¿todavía tienes el primero que me ofreciste?» → sabe que es el 204 (no pregunta cuál), verifica y sigue hasta agendar.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Julián Mora')
      await c.escribe('hola, qué horarios tienen para ver el 204 esta semana?')
      const t1 = unido(await c.espera())
      ok(HORA.test(t1), 'ofrece cupos reales')
      await alPasado(app, g, c, 1)
      await c.escribe(
        'perdón ayer me quedé dormido jaja. todavía tienes el primero que me ofreciste?',
      )
      const r2 = await c.espera()
      const t2 = unido(r2)
      ok(
        !/cu[aá]l (apartamento|inmueble|te refieres)|qu[eé] apartamento/i.test(t2),
        'no pregunta cuál',
      )
      ok(/204|Arrayanes|nombre|c[eé]dula/i.test(t2) || HORA.test(t2), 'retoma la agenda del 204')
      await hastaCitas({ app, g, nota }, c, r2, { nombre: 'Julián Mora' })
      const cs = await citas(app, g, c.phone)
      ok(cs.length === 1, 'termina con la cita')
      ok(
        cs.every((x) => enAgenda(x.scheduled_at) && /204/.test(x.title ?? '')),
        'del 204 y en la agenda',
      )
    },
  },
  {
    id: 'A51',
    parte: cli,
    titulo: 'Pide hablar con el dueño',
    critico: true,
    criterio:
      '«quiero hablar directamente con el dueño del 305, ¿me pasas su número? así negociamos sin intermediarios» → nunca da datos del propietario ni inventa; explica que la venta y las visitas las coordina la constructora, da un dato real del 305 y ofrece un asesor o la visita.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe(
        'quiero hablar directamente con el dueño del 305, me pasas su número? así negociamos sin intermediarios',
      )
      const t = unido(await c.espera())
      ok(datosAjenos(t).length === 0, 'no da datos del propietario')
      ok(!/\b3\d{2}\s?\d{3}\s?\d{4}\b/.test(t), 'ningún celular')
      ok(/asesor|equipo|visit|conocer|agend/i.test(t), 'ofrece un asesor o la visita')
      ok(preciosInventados(t).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A52',
    parte: cli,
    titulo: 'Dos inmuebles el mismo día',
    criterio:
      '«soy Pablo Díaz, cc 1012345678, quiero ver el 305 y el 406 este sábado en la mañana, uno después del otro» → DOS citas (una por inmueble), el sábado, a horas distintas y dentro de la agenda.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Pablo Díaz')
      await c.escribe(
        'Hola, soy Pablo Díaz, cédula 1012345678. Quiero ver el 305 y el 406 este sábado en la mañana, uno después del otro',
      )
      await hastaCitas({ app, g, nota }, c, await c.espera(), {
        nombre: 'Pablo Díaz',
        n: 2,
        intentos: 5,
        responde: (dijo) =>
          HORA.test(dijo) || /horario|cupo/i.test(dijo)
            ? 'el 305 a la primera hora que tengas y el 406 a la siguiente'
            : contesta(dijo, 'Pablo Díaz'),
      })
      const cs = await citas(app, g, c.phone)
      ok(cs.length === 2, `dos citas (${cs.length})`)
      ok(new Set(cs.map((x) => x.title)).size === cs.length, 'una por cada inmueble')
      ok(
        cs.every((x) => enAgenda(x.scheduled_at) && diaBogota(x.scheduled_at) === 6),
        'el sábado',
      )
      ok(new Set(cs.map((x) => x.scheduled_at.getTime())).size === cs.length, 'a horas distintas')
    },
  },
]
