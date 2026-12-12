import { describe, expect, it } from 'vitest'
import type { AgentRunResult } from '../../../src/integrations/ai/client'
import {
  normalizeAgentResult,
  stripInternalMarkers,
  writtenNoReplyMotive,
} from '../../../src/modules/assistant/internal-markers'

/*
 * () — Textos internos que la IA copió y le llegaron al cliente, tal cual se vieron
 * en la campaña (A24, A25, A29), y los que nunca deben tocarse.
 */

const result = (reply_text: string, extra: Partial<AgentRunResult> = {}): AgentRunResult => ({
  reply_text,
  media: [],
  actions_performed: [],
  escalated: false,
  context_update: null,
  usage: null,
  skipped_reason: null,
  fallback: false,
  ...extra,
})

describe('marcas internas del historial', () => {
  it('quita el menú ofrecido que copió la IA (A25/A29)', () => {
    expect(
      stripInternalMarkers(
        '¡Sí, tiene terraza! ¿Qué te gustaría hacer? [opciones que se le ofrecieron: 1. Agendar visita · 2. Ver más fotos · 3. Hablar con un asesor]',
      ),
    ).toBe('¡Sí, tiene terraza! ¿Qué te gustaría hacer?')
  })

  it('quita la opción elegida, ediciones y borrados; respeta el resto y los saltos de línea', () => {
    expect(
      stripInternalMarkers(
        'Perfecto (eligió: Ver más fotos) [opción del menú menu:more_photos], aquí van.\n\n¿Algo más?',
      ),
    ).toBe('Perfecto, aquí van.\n\n¿Algo más?')
    expect(stripInternalMarkers('Listo [eligió la opción 2]')).toBe('Listo')
    expect(stripInternalMarkers('Dale [editado; antes decía: "el de 3"]')).toBe('Dale')
    expect(stripInternalMarkers('[el cliente borró este mensaje; decía: "hola"] Hola')).toBe('Hola')
    expect(stripInternalMarkers('Hola [menú enviado con este mensaje: Agendar visita]')).toBe(
      'Hola',
    )
  })

  it('no toca textos normales con corchetes o paréntesis', () => {
    for (const t of [
      'El 204 (3 habitaciones) cuesta $372.000.000 [precio de lista]',
      '1. Apto 101 · 2. Apto 305',
      'Elegiste bien: el de Reserva del Molino',
    ]) {
      expect(stripInternalMarkers(t)).toBe(t)
    }
  })
})

describe('«Sin respuesta: …» escrito como texto (A24)', () => {
  it('reconoce el rótulo con o sin motivo', () => {
    expect(
      writtenNoReplyMotive(
        'Sin respuesta: Ya presenté las opciones y el usuario decidirá qué quiere ver.',
      ),
    ).toBe('Ya presenté las opciones y el usuario decidirá qué quiere ver')
    expect(writtenNoReplyMotive('[sin respuesta]')).toBe('sin motivo')
    expect(writtenNoReplyMotive('No respondo: el cliente solo agradeció')).toBe(
      'el cliente solo agradeció',
    )
    expect(writtenNoReplyMotive('sin_respuesta - solo un emoji')).toBe('solo un emoji')
  })

  it('una respuesta normal que empieza parecido no es «sin respuesta»', () => {
    for (const t of [
      'Sin respuesta aún del propietario, pero te aviso apenas confirme',
      'No respondo por WhatsApp temas de contratos, te paso con un asesor',
      'Hola, ¿sigues interesado?',
    ]) {
      expect(writtenNoReplyMotive(t)).toBeNull()
    }
  })

  it('normaliza el resultado: turno sin respuesta (nada sale) y sin menú', () => {
    const r = normalizeAgentResult(
      result('Sin respuesta: Ya presenté las opciones y el usuario decidirá qué quiere ver.', {
        quick_replies: { case: 'closing' } as unknown as AgentRunResult['quick_replies'],
      }),
    )
    expect(r).toMatchObject({
      reply_text: '',
      skipped_reason: 'no_reply',
      quick_replies: null,
      no_reply_reason: 'Ya presenté las opciones y el usuario decidirá qué quiere ver',
    })
  })

  it('con fotos que enviar solo se quita el rótulo; lo demás queda igual', () => {
    const media = [{ type: 'image', url: 'https://x/y.jpg' }] as unknown as AgentRunResult['media']
    expect(normalizeAgentResult(result('Sin respuesta', { media }))).toMatchObject({
      reply_text: '',
      skipped_reason: null,
    })
    const ok = result('Hola, ¿buscas comprar o arrendar?')
    expect(normalizeAgentResult(ok)).toBe(ok)
    const paused = result('Sin respuesta: x', { skipped_reason: 'bot_paused' })
    expect(normalizeAgentResult(paused)).toBe(paused)
  })

  it('si solo traía una marca interna, es un turno sin respuesta', () => {
    expect(
      normalizeAgentResult(result('[opciones que se le ofrecieron: 1. Agendar visita]')),
    ).toMatchObject({ reply_text: '', skipped_reason: 'no_reply' })
  })

  it('limpia las marcas del texto normal', () => {
    expect(
      normalizeAgentResult(result('¿Qué te gustaría hacer? [opciones que se le ofrecieron: 1. A]'))
        .reply_text,
    ).toBe('¿Qué te gustaría hacer?')
  })
})
