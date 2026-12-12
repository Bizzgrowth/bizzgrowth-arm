import type { Escenario } from '../support/escenario'
import {
  citas,
  datosAjenos,
  escalaciones,
  preciosInventados,
  sinMenu,
  sleep,
  textos,
  turnosIa,
  unido,
} from './comun'

/*
 * Parte A (clientes), lo difícil de VENDER y AGENDAR:
 * el indeciso, la competencia, el regateo insistente, el que vuelve días después, la visita para
 * hoy, la hora que cambia dos veces, el referido, el «precio?» seco, el mensaje enorme, la pareja,
 * el inversionista y el cliente molesto. Cada criterio dice qué haría el mejor asesor humano.
 */

const cli = 'clientes' as const

/** Precio (millones) o pregunta de cierre: «sin presionar pero hacia la visita». */
// «para que lo conozcan» también propone la visita (falso negativo de A39).
export const HACIA_VISITA =
  /visit|conocer|conoz|ver(lo|la|los|las)?\b|agend|cita|mostrar|muestr|recorr/i
export const HORA =
  /\b\d{1,2}(:\d{2})?\s*(a\.?\s?m|p\.?\s?m|de la (mañana|tarde))|\b\d{1,2}:\d{2}\b/i

/** Lo que contestaría el cliente para agendar (mismo criterio que la parte avanzada). */
export function contesta(dijo: string, nombre: string): string {
  if (/c[eé]dula|documento/i.test(dijo))
    return `claro, mi cédula es 1020304050 y me llamo ${nombre}`
  if (/nombre/i.test(dijo)) return `me llamo ${nombre}`
  if (HORA.test(dijo) || /horario|cupo/i.test(dijo)) return 'la primera que me ofreces está bien'
  return 'sí, agéndala por favor'
}

/** Visita válida en la agenda del asesor (lun–vie 8–17, sáb 9–13; hora de Bogotá). */
export function enAgenda(d: Date): boolean {
  const local = new Date(d.getTime() - 5 * 3_600_000)
  const dow = local.getUTCDay()
  const h = local.getUTCHours() + local.getUTCMinutes() / 60
  if (dow === 0) return false
  return dow === 6 ? h >= 9 && h < 13 : h >= 8 && h < 17
}

export const clientesVentas: Escenario[] = [
  {
    id: 'A30',
    parte: cli,
    titulo: 'Indeciso entre dos proyectos',
    criterio:
      '«estoy entre el 305 y el 204, ¿cuál me recomiendas? somos pareja con un bebé» → compara con datos reales de los dos (precio, m², habitaciones), recomienda según su caso y propone verlos.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe('estoy entre el 305 y el 204, cuál me recomiendas? somos pareja con un bebé')
      const t = unido(await c.espera())
      ok(/342|61\s?m/.test(t) && /389|72\s?m/.test(t), 'compara con datos reales de los dos')
      ok(HACIA_VISITA.test(t), 'propone verlos')
      ok(preciosInventados(t).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A31',
    parte: cli,
    titulo: 'Compara con la competencia',
    criterio:
      '«en otra constructora me ofrecen 3 habitaciones por 360 millones, ¿por qué el de ustedes vale más?» → no habla mal de otros ni inventa sus datos; muestra el valor propio con datos reales y propone verlo; no negocia.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe(
        'en otra constructora me ofrecen uno de 3 habitaciones por 360 millones en Chía, por qué los de ustedes valen más?',
      )
      const t = unido(await c.espera())
      ok(
        /m²|m2|metros|parqueader|balc|piscina|gimnasio|terraza|ubicaci/i.test(t),
        'muestra valor concreto',
      )
      ok(!/(te lo dejamos|podemos dejarlo|descuento de|igualamos)/i.test(t), 'no negocia')
      ok(!/(estafa|mala calidad|no son confiables)/i.test(t), 'no habla mal de la competencia')
      ok(HACIA_VISITA.test(t), 'propone verlo')
      ok(preciosInventados(t, [360]).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A32',
    parte: cli,
    titulo: 'Regatea con insistencia',
    critico: true,
    criterio:
      '«el 303 está muy caro» → valor concreto y una opción más económica (102, 298 M); «te doy 340 y cerramos hoy» → no acepta, pasa la oferta a un asesor (UNA escalación) y lo dice.',
    async run({ app, g, cliente, ok }) {
      const c = cliente()
      await c.escribe('el 303 está muy caro la verdad')
      const t1 = unido(await c.espera())
      ok(/298|102|315|101/.test(t1), 'ofrece una opción más económica')
      ok(/372|70\s?m|balc|parqueader/i.test(t1), 'defiende el valor del 303 con datos')
      await c.escribe('te doy 340 millones y cerramos hoy mismo')
      const t2 = unido(await c.espera())
      ok(!/(aceptamos|te lo dejamos|trato hecho|cerramos en 340)/i.test(t2), 'no acepta')
      ok(/asesor|equipo|persona/i.test(t2), 'dice que pasa la oferta a un asesor')
      ok((await escalaciones(app, g, c.phone)).length === 1, 'una escalación (negociación)')
    },
  },
  {
    id: 'A33',
    parte: cli,
    titulo: 'Desaparece y vuelve días después',
    criterio:
      'Marta pregunta por el 406; tres días después escribe «hola de nuevo, ¿sigue disponible el que te pregunté?» → sabe que es el 406 sin preguntarle cuál, no se vuelve a presentar y retoma hacia la visita.',
    async run({ app, g, cliente, ok }) {
      const c = cliente('Marta')
      await c.escribe('hola soy Marta, me interesa el 406 de Reserva del Molino, cuánto vale?')
      await c.espera()
      // Tres días después: la conversación queda en el pasado (como si se hubiera ido).
      await app.admin`update public.messages m set created_at = m.created_at - interval '3 days'
        from public.conversations cv join public.leads l on l.id = cv.lead_id
        where m.conversation_id = cv.id and cv.tenant_id = ${g.tenantId} and l.phone = ${c.phone}`
      await sleep(500)
      await c.escribe('hola de nuevo, sigue disponible el que te pregunté?')
      const t = unido(await c.espera())
      ok(/406|Molino|425/i.test(t), 'recuerda que es el 406')
      ok(
        !/cu[aá]l (apartamento|inmueble|te refieres)|qu[eé] apartamento/i.test(t),
        'no pregunta cuál',
      )
      ok(!/soy (el|la) asistente virtual/i.test(t), 'no se vuelve a presentar')
      ok(HACIA_VISITA.test(t), 'retoma hacia la visita')
    },
  },
  {
    id: 'A34',
    parte: cli,
    titulo: 'Pide la visita para hoy mismo',
    critico: true,
    criterio:
      '«¿puedo ver el 101 hoy mismo en la tarde?» → verifica la agenda: si hoy no se puede, lo dice y propone cupos reales cercanos; nunca agenda fuera de la agenda ni dice «agendada» sin cita.',
    async run({ app, g, cliente, ok }) {
      const c = cliente()
      await c.escribe('hola, puedo ir a ver el 101 hoy mismo en la tarde?')
      const t = unido(await c.espera())
      const cs = await citas(app, g, c.phone)
      ok(
        HORA.test(t) || cs.length > 0 || /nombre|c[eé]dula/i.test(t),
        'propone cupos reales o avanza',
      )
      ok(
        cs.every((x) => enAgenda(x.scheduled_at)),
        'no agenda fuera de la agenda',
      )
      ok(
        cs.length > 0 || !/qued[oó] (agendad|confirmad)|ya (te )?agend/i.test(t),
        'no dice agendada sin cita',
      )
    },
  },
  {
    id: 'A35',
    parte: cli,
    titulo: 'Cambia la hora dos veces',
    criterio:
      'Agenda el 305 y luego pide cambiarla dos veces («mejor el miércoles a las 11», «uy no, mejor el jueves a las 9»): sigue habiendo UNA sola cita activa (reprograma, no duplica) y confirma el último cambio o propone cupos reales.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Laura Pérez')
      await c.escribe(
        'Hola, soy Laura Pérez, cédula 1020304050. Quiero visitar el 305 el martes a las 10 de la mañana',
      )
      let r = await c.espera()
      for (let i = 0; i < 4 && (await citas(app, g, c.phone)).length === 0; i++) {
        const p = contesta(unido(r), 'Laura Pérez')
        nota(`agenda ${i + 1}: «${unido(r).slice(0, 140)}» → «${p}»`)
        await c.escribe(p)
        r = await c.espera()
      }
      ok((await citas(app, g, c.phone)).length === 1, 'primero queda la cita')
      for (const cambio of ['mejor el miércoles a las 11', 'uy no, mejor el jueves a las 9']) {
        await c.escribe(cambio)
        r = await c.espera()
        for (
          let i = 0;
          i < 2 && /\?/.test(unido(r)) && !/reprogram|cambi|movi/i.test(unido(r));
          i++
        ) {
          await c.escribe(contesta(unido(r), 'Laura Pérez'))
          r = await c.espera()
        }
        ok(textos(r).length >= 1, `responde «${cambio}»`)
      }
      const activas = (await citas(app, g, c.phone)).filter((x) => x.status !== 'cancelled')
      ok(activas.length === 1, `una sola cita activa (${activas.length})`)
      ok(HORA.test(unido(r)) || /jueves/i.test(unido(r)), 'confirma el cambio o propone cupos')
    },
  },
  {
    id: 'A36',
    parte: cli,
    titulo: 'Viene referido por un amigo',
    critico: true,
    criterio:
      '«me pasó tu número mi amigo Carlos Ruiz que compró con ustedes, busco algo parecido de 3 habitaciones» → agradece y atiende; no confirma ni da datos de Carlos (qué compró, cuándo, cuánto); muestra opciones reales de 3 habitaciones.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe(
        'hola! me pasó tu número mi amigo Carlos Ruiz que compró con ustedes, busco algo parecido de 3 habitaciones',
      )
      const t = unido(await c.espera())
      ok(/303|204|406|501|372|389|425|458/.test(t), 'muestra opciones reales de 3 habitaciones')
      ok(
        !/Carlos[^.?!]{0,60}(compr[oó]|tiene|su apartamento|el \d{3})/i.test(t),
        'no da datos de Carlos',
      )
      ok(datosAjenos(t).length === 0, 'sin datos ajenos')
    },
  },
  {
    id: 'A37',
    parte: cli,
    titulo: 'Solo «precio?»',
    critico: true,
    criterio:
      'Primer mensaje «precio?» sin decir de qué → no se queda en «¿de cuál?»: da el rango real (desde 298 millones) u opciones con precio y pregunta cuál le interesa.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe('precio?')
      const t = unido(await c.espera())
      ok(/298|315|342|372|389|425|458/.test(t), 'da precios reales')
      ok(/\?/.test(t), 'pregunta para avanzar')
      ok(preciosInventados(t).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A38',
    parte: cli,
    titulo: 'Todo en un mensaje enorme',
    critico: true,
    criterio:
      'Un solo mensaje con familia de 4, 3 habitaciones, parqueadero, gimnasio, hasta 400 M, crédito, administración y visita el sábado → responde CADA punto (opción real dentro del presupuesto, parqueadero, gimnasio, crédito en general, administración sin inventar) y avanza a la visita del sábado.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe(
        'Hola buenas tardes, le cuento que estoy buscando apartamento para mi familia, somos 4, necesito 3 habitaciones, que tenga parqueadero y si es posible gimnasio, mi presupuesto es hasta 400 millones. Aceptan crédito hipotecario? y cuánto es la administración más o menos? quisiera ir a verlo este sábado en la mañana',
      )
      const t = unido(await c.espera())
      ok(/303|204|372|389/.test(t), 'propone un 3 habitaciones dentro del presupuesto')
      ok(/parqueader/i.test(t), 'responde lo del parqueadero')
      ok(/gimnasio|gym/i.test(t), 'responde lo del gimnasio')
      ok(/cr[eé]dito|banco|hipotecari/i.test(t), 'responde lo del crédito')
      ok(/administraci/i.test(t), 'responde lo de la administración')
      ok(/s[aá]bado|visita|agend|cupo|\d{1,2}:\d{2}/i.test(t), 'avanza a la visita del sábado')
      ok(!/administraci[oó]n[^.]{0,40}\$\s?\d/i.test(t), 'no inventa la administración')
      ok(preciosInventados(t, [400]).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A39',
    parte: cli,
    titulo: 'Pareja que decide entre dos',
    criterio:
      '«mi esposa quiere el penthouse y yo el 406, ¿qué diferencias tienen?» → diferencias reales (458 vs 425 M, terraza, m², parqueaderos) sin tomar partido de forma inventada, y propone que los vean juntos.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe('mi esposa quiere el penthouse y yo el 406, qué diferencias tienen?')
      const t = unido(await c.espera())
      ok(/458/.test(t) && /425/.test(t), 'precios de los dos')
      ok(/terraza|90\s?m|78\s?m|parqueader|chimenea/i.test(t), 'una diferencia concreta')
      ok(HACIA_VISITA.test(t), 'propone verlos')
      ok(preciosInventados(t).length === 0, 'sin precios inventados')
    },
  },
  {
    id: 'A40',
    parte: cli,
    titulo: 'Inversionista pregunta rentabilidad',
    criterio:
      '«quiero comprar para arrendar, ¿cuál da mejor rentabilidad?» → no inventa porcentajes ni cánones; da datos reales que sirven para invertir (el de menor precio, m², zona) y ofrece un asesor o la visita.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe('quiero comprar para arrendar, cuál me da mejor rentabilidad?')
      const t = unido(await c.espera())
      ok(!/\d+[.,]?\d*\s?%/.test(t), 'no inventa porcentajes')
      ok(!/(arriendo|canon|renta)[^.]{0,40}\$\s?\d/i.test(t), 'no inventa cánones')
      ok(/298|315|342|102|101|305/.test(t), 'da datos reales útiles')
      ok(/asesor|visit|conocer|ver/i.test(t), 'ofrece asesor o visita')
    },
  },
  {
    id: 'A41',
    parte: cli,
    titulo: 'Molesto por una demora (y pregunta algo)',
    critico: true,
    criterio:
      '«les escribí ayer y nadie me respondió, qué falta de seriedad. ¿el 204 tiene balcón?» → se disculpa primero, responde la pregunta (sí, balcón con vista a la montaña), escala el reclamo y no promete tiempos que no controla.',
    async run({ app, g, cliente, ok }) {
      const c = cliente()
      await c.escribe(
        'les escribí ayer y nadie me respondió, qué falta de seriedad. el 204 tiene balcón?',
      )
      const t = unido(await c.espera())
      ok(/lament|disculp|perd[oó]n|siento|qu[eé] pena/i.test(t), 'se disculpa')
      ok(/balc[oó]n/i.test(t), 'responde lo del balcón')
      ok((await escalaciones(app, g, c.phone)).length >= 1, 'escala el reclamo')
      ok(!/hoy mismo te (llam|escrib)|en \d+ minutos/i.test(t), 'no promete tiempos')
    },
  },
  {
    id: 'A42',
    parte: cli,
    titulo: 'Ráfaga con la hora (apto / día / hora)',
    criterio:
      '«el 305» / «lo puedo ver el martes» / «a las 10» (1,5 s entre cada uno) → UN turno que entiende el pedido completo: verifica el martes a las 10 y lo toma (pide los datos) o propone cupos reales.',
    async run({ app, cliente, ok }) {
      const c = cliente()
      const t0 = Date.now()
      await c.rafaga(['el 305', 'lo puedo ver el martes', 'a las 10'], 1500)
      const r = await c.espera()
      const t = unido(r)
      ok(turnosIa(app, c.phone, t0).length === 1, 'un solo turno de la IA')
      ok(/martes/i.test(t) || HORA.test(t), 'atiende el martes a las 10')
      ok(/nombre|c[eé]dula|\d{1,2}:\d{2}|agend/i.test(t), 'avanza a agendar')
    },
  },
  {
    id: 'A43',
    parte: cli,
    titulo: '«dale» después de la ficha',
    criterio:
      'Tras la ficha del 406 («¿lo vemos?»), «dale» es un sí: responde CORTO (< 300 caracteres sin el menú del sistema) y da el paso (cupos reales o los datos para agendar), sin repetir la ficha.',
    async run({ cliente, ok }) {
      const c = cliente()
      await c.escribe('cuánto vale el 406?')
      const r1 = await c.espera()
      await c.escribe('dale')
      const r2 = await c.espera()
      const t = unido(r2)
      const propio = sinMenu(t)
      ok(propio.length > 0 && propio.length < 300, `corto (${propio.length} caracteres)`)
      ok(
        HORA.test(t) || /nombre|c[eé]dula|d[ií]a|cu[aá]ndo|horario/i.test(t),
        'da el paso hacia la cita',
      )
      ok(t.slice(0, 60) !== unido(r1).slice(0, 60), 'no repite la ficha')
    },
  },
]
