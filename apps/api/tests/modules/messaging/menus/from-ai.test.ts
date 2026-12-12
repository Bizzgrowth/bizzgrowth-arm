import { assistantMenusConfigSchema, defaultAssistantMenusConfig } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { menuFromAi, menusForAgent } from '../../../../src/modules/messaging/menus/from-ai'

/* Del pedido de la IA al menú que sale, con los textos de la inmobiliaria. */

const P1 = '11111111-2222-4333-8444-555555555555'
const P2 = '11111111-2222-4333-8444-666666666666'

describe('menusForAgent', () => {
  it('apagado o sin casos encendidos → null', () => {
    expect(menusForAgent(assistantMenusConfigSchema.parse({ enabled: false }))).toBeNull()
    const none = assistantMenusConfigSchema.parse({
      menus: {
        after_property: { enabled: false },
        after_listing: { enabled: false },
        offer_slots: { enabled: false },
      },
    })
    expect(menusForAgent(none)).toBeNull()
  })
  it('lleva las acciones y textos de la inmobiliaria', () => {
    const m = menusForAgent(defaultAssistantMenusConfig())
    expect(m?.cases.after_property.options.map((o) => o.action)).toEqual([
      'schedule_visit',
      'more_photos',
      'talk_to_advisor',
    ])
    expect(m?.cases.closing.enabled).toBe(false)
  })
})

describe('menuFromAi', () => {
  const cfg = defaultAssistantMenusConfig()

  it('caso fijo: opciones de la configuración, la IA solo puede quitar', () => {
    const r = menuFromAi(
      cfg,
      { menu: 'after_property', omit: ['more_photos', 'pagar'] },
      {
        body: 'El 302.',
      },
    )
    expect(r?.menu.body).toBe('El 302.\n\n¿Qué te gustaría hacer?')
    expect(r?.menu.options).toEqual([
      { id: 'menu:schedule_visit', title: 'Agendar visita' },
      { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' },
    ])
  })

  it('caso apagado o inexistente → null', () => {
    expect(menuFromAi(cfg, { menu: 'closing' }, { body: 'x' })).toBeNull()
    expect(menuFromAi(cfg, { menu: 'pagar' }, { body: 'x' })).toBeNull()
    expect(menuFromAi(cfg, null, { body: 'x' })).toBeNull()
  })

  it('listado: solo inmuebles que estaban en el listado', () => {
    const r = menuFromAi(
      cfg,
      {
        menu: 'after_listing',
        options: [
          { id: `menu:prop:${P1}`, title: 'Apto 302' },
          { id: `menu:prop:${P2}`, title: 'Apto 505' },
          { id: 'menu:prop:no-es-uuid', title: 'X' },
        ],
      },
      { body: 'Lista', listedIds: [P1, P2] },
    )
    expect(r?.menu.options.map((o) => o.title)).toEqual(['Apto 302', 'Apto 505'])
    // Uno solo de los listados no es un menú.
    expect(
      menuFromAi(
        cfg,
        { menu: 'after_listing', options: [{ id: `menu:prop:${P1}`, title: 'Apto 302' }] },
        { body: 'Lista', listedIds: [P1] },
      ),
    ).toBeNull()
  })

  it('horarios: ids de cupo válidos y hasta el máximo de la inmobiliaria (3)', () => {
    const slots = ['09', '10', '11', '12'].map((h) => ({
      id: `menu:slot:2026-12-09T${h}:00:00-05:00`,
      title: `${h}:00`,
    }))
    const r = menuFromAi(
      cfg,
      { menu: 'offer_slots', options: [...slots, { id: 'menu:slot:mañana', title: 'x' }] },
      { body: '' },
    )
    expect(r?.menu.options).toHaveLength(3)
    expect(r?.menu.body).toBe('¿Qué horario te sirve?')
  })
})
