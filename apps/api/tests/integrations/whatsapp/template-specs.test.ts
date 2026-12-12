import { COLD_FOLLOWUP_OPTION_IDS } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  FOLLOWUP_TEMPLATE_NAME,
  META_TEMPLATE_SPECS,
  metaTemplatePayload,
  renderTemplateBody,
} from '../../../src/integrations/whatsapp'
import { followupTemplate } from '../../../src/modules/messaging/client-automations/followup-template'

/*
 * Especificación de las plantillas de Meta (CANALES-Y-BANDEJA.md §4.3) y la plantilla del
 * seguimiento en frío es MARKETING, con dos botones de respuesta rápida y su salida explícita.
 */

const vars = (body: string) => [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))

describe('especificación de plantillas de Meta', () => {
  it('cada plantilla trae un ejemplo por variable y sus variables van de 1 a n', () => {
    for (const spec of META_TEMPLATE_SPECS) {
      const n = vars(spec.body)
      expect(new Set(n).size, spec.name).toBe(spec.example.length)
      expect(Math.max(...n), spec.name).toBe(spec.example.length)
    }
  })

  it('`seguimiento_cliente` es MARKETING, con «Sí, cuéntame» / «Ya no busco»', () => {
    const spec = META_TEMPLATE_SPECS.find((s) => s.name === FOLLOWUP_TEMPLATE_NAME)
    if (!spec) throw new Error('falta la plantilla del seguimiento')
    expect(spec).toMatchObject({
      category: 'MARKETING',
      quickReplies: ['Sí, cuéntame', 'Ya no busco'],
    })
    // Sin precios ni datos sensibles; con la forma de salir en el texto.
    expect(spec.body).not.toMatch(/\$|precio|cédula|contraseña/i)
    expect(spec.body).toContain('Ya no busco')
    // Las demás siguen siendo UTILITY.
    expect(
      META_TEMPLATE_SPECS.filter((s) => s.category === 'MARKETING').map((s) => s.name),
    ).toEqual([FOLLOWUP_TEMPLATE_NAME])
    const payload = metaTemplatePayload(spec, 'es')
    expect(payload).toMatchObject({
      name: 'seguimiento_cliente',
      category: 'MARKETING',
      language: 'es',
      components: [
        { type: 'BODY', example: { body_text: [['Laura', 'Sofía', 'Inmobiliaria Andina']] } },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'QUICK_REPLY', text: 'Sí, cuéntame' },
            { type: 'QUICK_REPLY', text: 'Ya no busco' },
          ],
        },
      ],
    })
  })

  it('El mensaje lleva el nombre del cliente, del Empleado IA y de la inmobiliaria', () => {
    const now = new Date('2026-03-03T15:00:00Z')
    const t = followupTemplate({
      clientName: 'Laura Gómez',
      assistantName: 'Sofía',
      tenantName: 'Inmobiliaria Andina',
      now,
    })
    expect(t.message.params).toEqual(['Laura', 'Sofía', 'Inmobiliaria Andina'])
    expect(t.text).toBe(renderTemplateBody(FOLLOWUP_TEMPLATE_NAME, t.message.params))
    expect(t.text.startsWith('Hola Laura, soy Sofía de Inmobiliaria Andina.')).toBe(true)
    expect(t.message.buttons?.map((b) => b.payload)).toEqual([
      COLD_FOLLOWUP_OPTION_IDS.yes,
      COLD_FOLLOWUP_OPTION_IDS.stop,
    ])
    expect(t.menu.options.map((o) => o.id)).toEqual(t.message.buttons?.map((b) => b.payload))
    expect(Date.parse(t.menu.expiresAt ?? '')).toBeGreaterThan(now.getTime())
    // Sin nombre usable ni nombre del Empleado IA: nunca un «-» suelto.
    const anon = followupTemplate({ clientName: null, assistantName: null, tenantName: 'X', now })
    expect(anon.text.startsWith('Hola de nuevo, soy el asistente virtual de X.')).toBe(true)
  })
})
