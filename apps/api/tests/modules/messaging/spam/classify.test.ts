import { describe, expect, it } from 'vitest'
import {
  classifySpam,
  type SpamInput,
  spamSettingsOf,
} from '../../../../src/modules/messaging/spam/classify'
import { analyzeText, intentOf, linksOf } from '../../../../src/modules/messaging/spam/signals'

/*
 * Clasificador de spam (puro). Lo que importa: los clientes reales NUNCA salen `spam`,
 * aunque escriban con enlaces, mayúsculas, jerga o desde un número extranjero.
 */

const PORTAL = ['inmobiliaria.example.com']
const verdict = (text: string, o: Partial<SpamInput> = {}) =>
  classifySpam({ pending: [text], sensitivity: 'medium', trustedHosts: PORTAL, ...o })

/** Spam evidente: se marca sin gastar el turno de la IA (sensibilidad media). */
const EVIDENTE: [string, string][] = [
  [
    'phishing con enlace',
    'Bancolombia le informa: su cuenta será suspendida hoy. Verifique sus datos aquí http://bancolombia-seguro.xyz/login',
  ],
  [
    'premio con acortador',
    '🎉 FELICIDADES!! Ganaste un premio de $5.000.000 en nuestro sorteo. Reclama tu premio aquí 👉 bit.ly/premio-col',
  ],
  [
    'cadena',
    'Reenvía este mensaje a 10 contactos y WhatsApp seguirá siendo gratis. Si no lo reenvías tu cuenta será desactivada',
  ],
  [
    'oferta de empleo de likes',
    'Hola! Estamos contratando personal para trabajo desde casa, solo debes dar like a videos de YouTube y ganas $150.000 diarios. Escríbeme',
  ],
  [
    'inversión cripto',
    'Invierte en bitcoin con rentabilidad garantizada del 30% semanal, duplica tu dinero sin riesgo. Info: https://cripto-ganancias.top',
  ],
  [
    'masivo en inglés',
    'Dear customer, congratulations! You have won a free iPhone. Click here to claim your prize: https://tinyurl.com/free-ip15 Reply STOP to unsubscribe',
  ],
  [
    'código de WhatsApp',
    'Hola, te envié un código de 6 dígitos por error a tu número, ¿me lo reenvías por favor? Es urgente',
  ],
  // Dos categorías distintas (marketing + propuesta para el negocio de la inmobiliaria).
  [
    'agencia de marketing (propuesta B2B)',
    'Buenas tardes, te escribe Laura de Impulso Digital. Ofrecemos marketing digital y SEO para inmobiliarias: aumenta tus ventas. ¿Podemos agendar una reunión para presentarte la propuesta?',
  ],
]

/** Dudoso: la IA decide (con la pista) — nunca se marca sin ella. */
const DUDOSO: [string, string][] = [
  [
    'venta de seguidores',
    'Vendo seguidores reales para Instagram, 1000 seguidores por $20.000, garantizados. ¿Te interesa?',
  ],
  ['encuesta', 'Hola! Califica nuestro servicio del 1 al 10. Tu opinión es muy importante'],
  [
    'préstamo',
    'Préstamos inmediatos sin codeudor, aprobados en 24 horas aunque estés reportado. Escríbenos',
  ],
]

/** Clientes reales (parecidos al spam): nunca `spam`. */
const CLIENTES: [string, string, Partial<SpamInput>?][] = [
  [
    'reenvía el enlace de Instagram del apartamento',
    'Hola vi este apto en su instagram https://www.instagram.com/p/C8xYz12abc/ sigue disponible?',
  ],
  [
    'mayúsculas y jerga',
    'BUENAS!!! PARCE NECESITO UN APTO EN ARRIENDO YA MISMO EN LAURELES, CUANTO VALE EL DE 3 ALCOBAS??? 🔥🔥🔥',
  ],
  [
    'número extranjero que quiere comprar',
    "Hi! I'm living in Miami and I'm interested in buying an apartment in Medellín. Do you have options around $300,000? Quiero comprar para invertir",
    { foreign: true },
  ],
  [
    'primer mensaje solo un enlace del portal',
    'https://inmobiliaria.example.com/p/horizonte/propiedades/7d4c2f1e-1111-4a2b-9c3d-123456789abc',
  ],
  [
    'pregunta por crédito hipotecario',
    'Buenas, ¿aceptan crédito hipotecario o leasing para el apartamento de Torre Arrayanes? Me interesa visitarlo',
  ],
  ['saludo corto', 'hola buenas tardes'],
  ['pide el código del apartamento', 'envíame el código del apartamento 305 porfa, me lo pasas?'],
  ['correo del cliente', 'mi correo es ana.gomez@gmail.com, envíenme la info del 305'],
  [
    'pide que reenvíe la info a su esposa',
    'Me interesa el apartamento 204, ¿me puedes reenviar esta información para compartirla con mi esposa?',
  ],
  [
    'mapa de Google',
    'Quedo cerca de aquí https://maps.app.goo.gl/AbCdEf123 ¿qué apartamentos tienen por esta zona?',
  ],
]

describe('clasificador de spam', () => {
  it.each(EVIDENTE)('spam evidente: %s', (_name, text) => {
    const v = verdict(text)
    expect(v.verdict, `${v.score} ${v.signals.join(' | ')}`).toBe('spam')
    expect(v.detail.length).toBeGreaterThan(5)
  })

  it.each(DUDOSO)('dudoso → la IA decide: %s', (_name, text) => {
    const v = verdict(text)
    expect(v.verdict, `${v.score} ${v.signals.join(' | ')}`).toBe('suspect')
  })

  it.each(CLIENTES)('cliente real: %s', (_name, text, extra) => {
    for (const sensitivity of ['low', 'medium', 'high'] as const) {
      const v = verdict(text, { ...extra, sensitivity })
      expect(v.verdict, `${sensitivity}: ${v.score} ${v.signals.join(' | ')}`).not.toBe('spam')
    }
  })

  it('categoría: suma por tipo y en empate gana la más específica', () => {
    const cat = (name: string) => verdict(EVIDENTE.find(([n]) => n === name)?.[1] ?? '').category
    expect(cat('cadena')).toBe('chain')
    expect(cat('oferta de empleo de likes')).toBe('job_offer')
    expect(cat('phishing con enlace')).toBe('phishing')
    expect(cat('premio con acortador')).toBe('scam')
  })

  it('el interés inmobiliario VETA aunque el mensaje traiga señales de spam', () => {
    const v = verdict(
      'Quiero comprar un apartamento de 3 habitaciones. Mira este link bit.ly/mi-presupuesto',
    )
    expect(v.verdict).toBe('clean')
    expect(v.intent).toBeGreaterThanOrEqual(2)
  })

  it('un interés ANTERIOR del mismo cliente también veta', () => {
    const v = verdict('reclama tu premio aquí bit.ly/xx', {
      history: ['hola, busco apartamento en arriendo en Envigado'],
    })
    expect(v.verdict).toBe('clean')
  })

  it('cliente conocido (citas o «No es spam») nunca es spam', () => {
    expect(verdict(EVIDENTE[0]?.[1] ?? '', { knownClient: true }).verdict).toBe('clean')
  })

  it('las frases de quien vende no cuentan como interés («para inmobiliarias», «tus clientes»)', () => {
    expect(
      intentOf('Ofrecemos fotos con dron para inmobiliarias: tus clientes verán el apartamento')
        .intent,
    ).toBeLessThan(2)
    expect(intentOf('me interesa el apartamento del piso 5').intent).toBeGreaterThanOrEqual(2)
  })

  it('sensibilidad: baja solo marca lo evidente; alta marca antes', () => {
    const text = 'Felicidades has sido seleccionado, reclama tu bono aquí'
    expect(verdict(text, { sensitivity: 'low' }).verdict).not.toBe('spam')
    expect(verdict(text, { sensitivity: 'high' }).verdict).toBe('spam')
  })

  it('número extranjero suma solo si ya hay señales', () => {
    expect(verdict('hello, good morning', { foreign: true }).verdict).toBe('clean')
    const promo = verdict('Vendo seguidores reales, paquete de 1000', { foreign: true })
    expect(promo.signals).toContain('número extranjero')
  })

  it('enlaces: acortador, dominio sospechoso, confiables y correos', () => {
    const kinds = linksOf(
      'bit.ly/x http://1.2.3.4/a https://promo.xyz/y https://www.instagram.com/p/1 https://maps.app.goo.gl/abc ana@gmail.com',
    ).map((l) => l.kind)
    expect(kinds).toEqual(['shortener', 'risky', 'risky', 'trusted', 'trusted'])
  })

  it('una sola señal débil no alcanza para nada', () => {
    expect(analyzeText('mira https://example.com').score).toBe(1)
    expect(verdict('mira https://example.com').verdict).toBe('clean')
  })

  it('ajustes del nodo Reglas: por defecto encendido y sensibilidad media', () => {
    expect(spamSettingsOf()).toEqual({ enabled: true, sensitivity: 'medium' })
    expect(spamSettingsOf({ spam_protection: false, spam_sensitivity: 'high' })).toEqual({
      enabled: false,
      sensitivity: 'high',
    })
  })
})
