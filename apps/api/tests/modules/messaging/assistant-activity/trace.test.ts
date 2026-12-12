import { describe, expect, it } from 'vitest'
import { assistantStepOf } from '../../../../src/modules/bot-gateway/activity-step'
import {
  maskSensitive,
  traceSteps,
} from '../../../../src/modules/messaging/assistant-activity/trace'

/*
 * Traza interna del Empleado IA: pasos resumidos sin datos de contacto ni argumentos
 * completos, y el paso que publica la pasarela por ruta.
 */

describe('traceSteps', () => {
  it('herramienta → paso, resumen con claves conocidas, conteo y duración', () => {
    const steps = traceSteps([
      {
        name: 'buscar_propiedades',
        args: { city: 'Medellín', zone: 'Laureles', price_max: 3_000_000, notes: 'secreto' },
        success: true,
        duration_ms: 812.4,
        summary: '{"success": true, "count": 3}',
      },
      {
        name: 'actualizar_lead',
        args: { name: 'Ana', telefono: '+573001234567', notes: 'mi correo ana@correo.com' },
        success: true,
        duration_ms: 40,
        summary: '{"success": true}',
      },
      { name: 'herramienta_nueva', args: {}, success: false, duration_ms: -3 },
      'basura',
      { args: {} },
    ])
    expect(steps).toEqual([
      {
        tool: 'buscar_propiedades',
        step: 'search_properties',
        ok: true,
        ms: 812,
        summary: 'ciudad: Medellín · zona: Laureles · hasta: 3.000.000 · 3 resultados',
      },
      { tool: 'actualizar_lead', step: 'save_lead', ok: true, ms: 40, summary: '' },
      { tool: 'herramienta_nueva', step: null, ok: false, ms: 0, summary: '' },
    ])
    expect(JSON.stringify(steps)).not.toContain('secreto')
    expect(JSON.stringify(steps)).not.toContain('3001234567')
  })

  it('La decisión «sin respuesta» no es un paso (ya es el titular y el motivo)', () => {
    const steps = traceSteps([
      { name: 'consultar_historial', success: true, args: { texto: 'cita' } },
      { name: 'sin_respuesta', success: true, args: { motivo: 'Se despidió' } },
    ])
    expect(steps.map((s) => s.tool)).toEqual(['consultar_historial'])
  })

  it('máximo 30 pasos', () => {
    const many = Array.from({ length: 40 }, () => ({ name: 'ver_propiedad', success: true }))
    expect(traceSteps(many)).toHaveLength(30)
  })
})

describe('maskSensitive', () => {
  it('enmascara teléfonos, correos y claves; respeta precios y horas', () => {
    const out = maskSensitive(
      'Llamar al +57 300 123 4567 o 3009876543, correo ana.p@correo.com, clave sk-abcdefghijklmnop1234. Presupuesto 1.200.000.000 a las 10:30',
    )
    expect(out).not.toContain('123 4567')
    expect(out).not.toContain('3009876543')
    expect(out).not.toContain('ana.p@correo.com')
    expect(out).not.toContain('sk-abcdefghijklmnop1234')
    expect(out).toContain('1.200.000.000')
    expect(out).toContain('10:30')
  })
})

describe('assistantStepOf (pasarela)', () => {
  it('ruta → paso; las de solo registro no muestran paso', () => {
    expect(assistantStepOf('POST', '/internal/bot/search-properties')).toBe('search_properties')
    expect(assistantStepOf('post', '/internal/bot/get-free-slots')).toBe('check_agenda')
    expect(assistantStepOf('POST', '/internal/bot/create-appointment')).toBe('book_appointment')
    expect(assistantStepOf('POST', '/internal/bot/create-escalation')).toBe('escalate')
    expect(assistantStepOf('GET', '/internal/bot/get-lead-context')).toBe('read_history')
    expect(assistantStepOf('POST', '/internal/bot/log-conversation')).toBeNull()
    expect(assistantStepOf('GET', '/internal/bot/search-properties')).toBeNull()
  })
})
