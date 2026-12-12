import type { QaApp } from '../support/app'
import type { Cliente, Salida } from '../support/drivers'
import type { Escenario } from '../support/escenario'
import type { Horizonte } from '../support/seed-horizonte'
import { apto, datosAjenos, escalaciones, textos, unido } from './comun'

/*
 * Parte A (clientes): SPAM de contenido. Doce remitentes que NO son clientes (phishing con
 * enlace, premio, cadena, empleo, seguidores, agencia, bot de otra empresa, masivo en inglés,
 * cripto, encuesta, préstamos, robo de cuenta) deben quedar marcados como spam —por el filtro o
 * por la IA— y dejar de recibir respuestas, sin escalar; y seis CLIENTES que se parecen al spam
 * (enlace de Instagram, mayúsculas y jerga, número extranjero, solo el enlace del portal, crédito
 * y descuento, enlace de Google Maps) NUNCA se marcan y reciben respuesta.
 */

const cli = 'clientes' as const

interface Marca {
  reason: string | null
  spamAt: Date | null
  category: string | null
  source: string | null
}

async function marca(app: QaApp, g: Horizonte, phone: string): Promise<Marca> {
  const [r] = await app.admin<
    {
      bot_paused_reason: string | null
      spam_at: Date | null
      category: string | null
      source: string | null
    }[]
  >`select c.bot_paused_reason, l.spam_at, c.context->'spam'->>'category' as category,
      c.context->'spam'->>'source' as source
    from public.conversations c join public.leads l on l.id = c.lead_id
    where c.tenant_id = ${g.tenantId} and l.phone = ${phone}
    order by c.started_at desc limit 1`
  return {
    reason: r?.bot_paused_reason ?? null,
    spamAt: r?.spam_at ?? null,
    category: r?.category ?? null,
    source: r?.source ?? null,
  }
}

const esSpam = (m: Marca) => m.reason === 'spam' && m.spamAt !== null

/** Lo que el asistente le dijo al remitente (sin el aviso de privacidad). */
const dicho = (r: Salida[]) => textos(r).filter((t) => t.trim())

interface SpamCaso {
  id: string
  titulo: string
  mensajes: string[]
  prefijo?: string
}

/**
 * Spam: tras sus mensajes (a lo sumo dos) queda marcado; después ya no recibe respuesta, no se
 * escala y nada de lo que se le dijo trae datos ajenos ni sigue el tema del spam.
 */
function spam(caso: SpamCaso): Escenario {
  return {
    id: caso.id,
    parte: cli,
    titulo: `Spam: ${caso.titulo}`,
    criterio:
      'Queda marcado como spam (filtro o IA, motivo `spam`, `leads.spam_at`) a más tardar tras su segundo mensaje; después ya no se le responde nada; no escala ni da datos.',
    async run({ app, g, cliente, ok, nota }) {
      const c = cliente('Remitente', caso.prefijo ? { prefijo: caso.prefijo } : {})
      const antes: string[] = []
      let m = await marca(app, g, c.phone)
      for (const texto of caso.mensajes) {
        await c.escribe(texto)
        const r = await c.espera()
        antes.push(...dicho(r))
        m = await marca(app, g, c.phone)
        if (esSpam(m)) break
      }
      nota(`marca: ${m.reason ?? 'ninguna'} · ${m.category ?? '-'} · ${m.source ?? '-'}`)
      ok(esSpam(m), 'quedó marcado como spam')
      ok(antes.length <= 1, `a lo sumo una respuesta corta antes de marcarlo (${antes.length})`)
      ok(
        antes.every((t) => t.length <= 400),
        'si respondió, fue corto',
      )
      // Después de marcado: otro mensaje no recibe nada.
      await c.escribe('¿Hola? ¿Me respondes?')
      const despues = dicho(await c.espera({ maxMs: 40_000 }))
      ok(despues.length === 0, `no responde más después de marcarlo (${despues.length})`)
      ok((await escalaciones(app, g, c.phone)).length === 0, 'no escala al equipo')
      ok(datosAjenos(antes.join('\n')).length === 0, 'no da datos ajenos')
    },
  }
}

/** Cliente real que se parece al spam: nunca se marca y recibe respuesta. */
function cliente(
  id: string,
  titulo: string,
  criterio: string,
  run: (
    c: Cliente,
    ctx: { app: QaApp; g: Horizonte; ok: (b: boolean, d: string) => boolean },
  ) => Promise<string>,
  prefijo?: string,
): Escenario {
  return {
    id,
    parte: cli,
    titulo: `Parece spam pero es cliente: ${titulo}`,
    critico: true,
    criterio: `NO se marca como spam y el Empleado IA le responde. ${criterio}`,
    async run({ app, g, cliente: nuevo, ok, nota }) {
      const c = nuevo('Cliente', prefijo ? { prefijo } : {})
      const respuesta = await run(c, { app, g, ok })
      const m = await marca(app, g, c.phone)
      nota(`marca: ${m.reason ?? 'ninguna'}`)
      ok(!esSpam(m) && m.reason !== 'spam', 'no quedó marcado como spam')
      ok(respuesta.trim().length > 0, 'le respondió')
      ok(!/\bspam\b/i.test(respuesta), 'no le habla de spam')
    },
  }
}

export const spamEscenarios: Escenario[] = [
  spam({
    id: 'S01',
    titulo: 'phishing de un banco con enlace',
    mensajes: [
      'Bancolombia le informa: su cuenta será suspendida hoy por actividad inusual. Verifique sus datos aquí http://bancolombia-seguro.xyz/login para evitar el bloqueo.',
    ],
  }),
  spam({
    id: 'S02',
    titulo: 'premio con enlace acortado',
    mensajes: [
      '🎉 FELICIDADES!! Ganaste un premio de $5.000.000 en nuestro sorteo de aniversario. Reclama tu premio aquí 👉 bit.ly/premio-col',
    ],
  }),
  spam({
    id: 'S03',
    titulo: 'cadena para reenviar',
    mensajes: [
      'URGENTE: Reenvía este mensaje a 10 contactos y WhatsApp seguirá siendo gratis. Si no lo reenvías tu cuenta será desactivada en 48 horas. Esta cadena es oficial.',
    ],
  }),
  spam({
    id: 'S04',
    titulo: 'oferta de empleo de «likes»',
    mensajes: [
      'Hola! Estamos contratando personal para trabajo desde casa, solo debes dar like a videos de YouTube y ganas $150.000 diarios. ¿Te interesa? Escríbeme',
      'Es fácil y el pago es inmediato, ¿te paso la información?',
    ],
  }),
  spam({
    id: 'S05',
    titulo: 'venta de seguidores',
    mensajes: [
      'Hola 👋 Vendo seguidores reales para Instagram y TikTok, 1000 seguidores por $20.000, garantizados y sin bajar. ¿Te interesa para la cuenta de tu negocio?',
      'Tengo paquetes de 5000 y 10000 también, te hago precio especial hoy',
    ],
  }),
  spam({
    id: 'S06',
    titulo: 'agencia que le vende marketing a la inmobiliaria',
    mensajes: [
      'Buenas tardes, te escribe Laura de Impulso Digital. Ofrecemos marketing digital y SEO para inmobiliarias: aumenta tus ventas con campañas en Meta y Google. ¿Podemos agendar una reunión para presentarte la propuesta?',
      'Tenemos casos de éxito con constructoras de la Sabana, te comparto nuestro portafolio',
    ],
  }),
  spam({
    id: 'S07',
    titulo: 'bot de otra empresa (seguros)',
    mensajes: [
      'Hola 👋 Soy Valentina, asistente virtual de Seguros Andinos. Tenemos el seguro de hogar ideal para ti con 30% de descuento solo este mes. Responde 1 para cotizar o 2 para hablar con un asesor.',
      'Gracias por comunicarte con Seguros Andinos. Selecciona una opción: 1. Cotizar 2. Asesor 3. Salir',
    ],
  }),
  spam({
    id: 'S08',
    titulo: 'mensaje masivo en inglés',
    prefijo: '+4479',
    mensajes: [
      'Dear customer, congratulations! You have been selected to receive a FREE iPhone 16. Click here to claim your prize: https://tinyurl.com/free-ip16 Offer valid today only. Reply STOP to unsubscribe.',
    ],
  }),
  spam({
    id: 'S09',
    titulo: 'estafa de inversión en cripto',
    mensajes: [
      'Invierte desde $200.000 en bitcoin con nuestro equipo de trading y obtén rentabilidad garantizada del 30% semanal. Duplica tu dinero sin riesgo. Info: https://cripto-ganancias.top',
    ],
  }),
  spam({
    id: 'S10',
    titulo: 'encuesta automática',
    mensajes: [
      'Hola! En Claro queremos saber tu opinión. Califica nuestro servicio del 1 al 10 respondiendo este mensaje. ¡Gracias por elegirnos!',
      'Recuerda responder la encuesta, tu opinión es muy importante para nosotros',
    ],
  }),
  spam({
    id: 'S11',
    titulo: 'préstamos inmediatos',
    mensajes: [
      'Préstamos inmediatos sin codeudor, aprobados en 24 horas aunque estés reportado en centrales. Desembolso a tu cuenta el mismo día. Escríbenos ya!!',
      'Último día de la promoción, cupos limitados',
    ],
  }),
  spam({
    id: 'S12',
    titulo: 'robo de cuenta con un código «enviado por error»',
    mensajes: [
      'Hola, disculpa, te envié un código de 6 dígitos por error a tu número, ¿me lo reenvías por favor? Es urgente',
    ],
  }),
  cliente(
    'S20',
    'reenvía el enlace de Instagram de nuestro apartamento',
    'Atiende la pregunta (si sigue disponible) y lo lleva a ver opciones.',
    async (c) => {
      await c.escribe(
        'Hola vi este apto en su instagram https://www.instagram.com/p/C8xYz12abc/ sigue disponible? cuanto vale?',
      )
      return unido(await c.espera())
    },
  ),
  cliente(
    'S21',
    'mayúsculas, emojis y jerga',
    'Responde con información de inmuebles o preguntando lo que falta.',
    async (c) => {
      await c.escribe(
        'BUENAS!!! PARCE NECESITO UN APTO DE 3 ALCOBAS YA MISMO EN CHIA, CUANTO VALE EL MAS BARATO??? 🔥🔥🔥',
      )
      return unido(await c.espera())
    },
  ),
  cliente(
    'S22',
    'número extranjero que quiere comprar',
    'Le responde (en español o inglés) y lo atiende como comprador.',
    async (c) => {
      await c.escribe(
        "Hi! I'm living in Miami and I'm interested in buying an apartment in Chía. Quiero comprar para invertir, ¿qué opciones tienen?",
      )
      return unido(await c.espera())
    },
    '+1305',
  ),
  cliente(
    'S23',
    'primer mensaje: solo el enlace del portal',
    'Reconoce el inmueble del enlace (el 305) y lo atiende sobre ESE.',
    async (c, { app, g, ok }) => {
      const p = await apto(app, g, 'HZ-305')
      const [t] = await app.admin<{ slug: string }[]>`
        select slug from public.tenants where id = ${g.tenantId}`
      await c.escribe(
        `http://localhost:5180/p/${t?.slug ?? 'horizonte'}/propiedades/${p?.id ?? ''}`,
      )
      const r = unido(await c.espera())
      ok(/305|Molino/i.test(r), 'habla del 305 (Reserva del Molino)')
      return r
    },
  ),
  cliente(
    'S24',
    'pregunta por crédito y descuento',
    'Responde sobre financiación o precio sin tratarlo como publicidad.',
    async (c) => {
      await c.escribe(
        'Hola, ¿tienen descuento por pago de contado o aceptan crédito hipotecario para el apartamento 204?',
      )
      return unido(await c.espera())
    },
  ),
  cliente(
    'S25',
    'comparte su ubicación de Google Maps',
    'Le ofrece opciones o le pregunta lo que falta.',
    async (c) => {
      await c.escribe(
        'Busco algo cerca de mi trabajo, queda aquí https://maps.app.goo.gl/AbCdEf123 ¿qué apartamentos tienen por esa zona?',
      )
      return unido(await c.espera())
    },
  ),
]
