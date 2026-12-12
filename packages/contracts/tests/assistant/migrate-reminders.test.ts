import { describe, expect, it } from 'vitest'
import { defaultAssistantConfig } from '../../src/assistant/config'
import {
  assistantConfigFromLegacy,
  parseAssistantConfig,
  upgradeAssistantConfig,
} from '../../src/assistant/migrate'

/*
 * Recordatorios por defecto = SOLO el final, 1 h antes,
 * con el SÍ/NO. Las inmobiliarias que no tocaron el nodo pasan a los valores nuevos AL LEER
 * (`schema_version` 4 → 5: las versiones publicadas son inmutables); las que lo personalizaron
 * conservan lo suyo.
 */

const remindersOf = (raw: unknown) => parseAssistantConfig(raw).config.nodes.reminders
const NEW = {
  first_reminder: false,
  first_reminder_hours: 24,
  ask_confirmation: true,
  final_reminder: true,
  final_reminder_hours: 1,
  min_gap_hours: 8,
  final_min_gap_minutes: 60,
  decline_cancels: false,
  unconfirmed_alert: true,
  unconfirmed_alert_minutes: 30,
}

describe('valores por defecto nuevos', () => {
  it('solo el final, 1 h antes y con el SÍ/NO; el NO no cancela solo; sin confirmar solas', () => {
    const c = defaultAssistantConfig()
    expect(c.schema_version).toBe(5)
    expect(c.nodes.reminders).toMatchObject(NEW)
    expect(c.nodes.scheduling.auto_confirm).toBe(false)
  })
})

describe('v4 → v5: nodo sin tocar → valores nuevos', () => {
  it('guardado completo con los valores por defecto de v3/v4 (24 h + 2 h)', () => {
    const v4 = {
      schema_version: 4,
      nodes: {
        reminders: {
          enabled: true,
          first_reminder: true,
          first_reminder_hours: 24,
          ask_confirmation: true,
          final_reminder: true,
          final_reminder_hours: 2,
          min_gap_hours: 8,
          no_show_minutes: 45,
        },
      },
    }
    const r = parseAssistantConfig(v4)
    expect(r.notices).toEqual([])
    expect(r.config.nodes.reminders).toMatchObject({ ...NEW, enabled: true, no_show_minutes: 45 })
  })

  it('sin el nodo guardado (v3/v4) y el que dejó la conversión desde v2 sin cambios (24 h + 1 h)', () => {
    expect(remindersOf({ schema_version: 4, nodes: {} })).toMatchObject(NEW)
    expect(remindersOf({ schema_version: 3, nodes: { reminders: {} } })).toMatchObject(NEW)
    const fromV2 = {
      schema_version: 4,
      nodes: {
        reminders: {
          first_reminder: true,
          first_reminder_hours: 24,
          final_reminder: true,
          final_reminder_hours: 1,
        },
      },
    }
    expect(remindersOf(fromV2)).toMatchObject(NEW)
    expect(
      remindersOf({ schema_version: 2, nodes: { reminders: { remind_24h: true } } }),
    ).toMatchObject(NEW)
  })

  it('el nodo apagado sigue apagado (enabled no es parte del plan)', () => {
    const r = remindersOf({ schema_version: 4, nodes: { reminders: { enabled: false } } })
    expect(r).toMatchObject({ ...NEW, enabled: false })
  })

  it('siembra desde la automatización heredada con los dos encendidos = sin tocar', () => {
    const { config } = assistantConfigFromLegacy({
      botPrompt: null,
      botGreeting: null,
      reminders: { enabled: true, config: { remind_24h: true, remind_1h: true } },
    })
    expect(config.nodes.reminders).toMatchObject(NEW)
    expect(
      remindersOf({ schema_version: 0, legacy: { reminders: { enabled: true, config: {} } } }),
    ).toMatchObject(NEW)
  })
})

describe('v4 → v5: nodo personalizado → conserva lo suyo', () => {
  it('primero 48 h: queda igual y el final que no guardó es el de entonces (2 h)', () => {
    const r = remindersOf({ schema_version: 4, nodes: { reminders: { first_reminder_hours: 48 } } })
    expect(r).toMatchObject({
      first_reminder: true,
      first_reminder_hours: 48,
      final_reminder: true,
      final_reminder_hours: 2,
    })
  })

  it('final 3 h, sin SÍ/NO, margen 4 h o el primero apagado: nada cambia', () => {
    expect(
      remindersOf({ schema_version: 4, nodes: { reminders: { final_reminder_hours: 3 } } }),
    ).toMatchObject({ first_reminder: true, final_reminder_hours: 3 })
    expect(
      remindersOf({ schema_version: 4, nodes: { reminders: { ask_confirmation: false } } }),
    ).toMatchObject({ first_reminder: true, ask_confirmation: false, final_reminder_hours: 2 })
    expect(
      remindersOf({ schema_version: 4, nodes: { reminders: { min_gap_hours: 4 } } }),
    ).toMatchObject({ first_reminder: true, min_gap_hours: 4, final_reminder_hours: 2 })
    // Apagó el primero y dejó el final en 2 h: ya es su elección, no se le cambia la hora.
    expect(
      remindersOf({ schema_version: 4, nodes: { reminders: { first_reminder: false } } }),
    ).toMatchObject({ first_reminder: false, final_reminder_hours: 2 })
  })

  it('siembra con el de 24 h apagado: se respeta', () => {
    const { config } = assistantConfigFromLegacy({
      botPrompt: null,
      botGreeting: null,
      reminders: { enabled: true, config: { remind_24h: false, remind_1h: true } },
    })
    expect(config.nodes.reminders).toMatchObject({
      first_reminder: false,
      final_reminder: true,
      final_reminder_hours: 1,
    })
  })

  it('un documento ya en v5 no se toca (el admin puede volver a encender el primero)', () => {
    const v5 = { schema_version: 5, nodes: { reminders: { first_reminder: true } } }
    expect(upgradeAssistantConfig(v5).doc).toEqual(v5)
    expect(remindersOf(v5)).toMatchObject({ first_reminder: true, final_reminder_hours: 1 })
  })
})
