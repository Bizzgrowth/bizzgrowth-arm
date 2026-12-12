import { describe, expect, it } from 'vitest'
import { defaultAssistantConfig } from '../../src/assistant/config'
import {
  assistantConfigFromLegacy,
  assistantLegacySeedDoc,
  parseAssistantConfig,
  upgradeAssistantConfig,
} from '../../src/assistant/migrate'

const legacy = (over: Partial<Parameters<typeof assistantConfigFromLegacy>[0]> = {}) => ({
  botPrompt: 'Somos Andina. Atiende con calidez.',
  botGreeting: 'Hola, soy el asistente de Andina',
  reminders: { enabled: true, config: { remind_24h: true, remind_1h: false } },
  ...over,
})

describe('configuración anterior → asistente', () => {
  it('instrucciones → Reglas, saludo → Bienvenida, recordatorios → Recordatorios', () => {
    const { config, notices } = assistantConfigFromLegacy(legacy())
    expect(notices).toEqual([])
    expect(config.nodes.rules.extra_instructions).toBe('Somos Andina. Atiende con calidez.')
    expect(config.nodes.welcome.greeting_guide).toBe('Hola, soy el asistente de Andina')
    // La automatización solo decía encendido/apagado: horas por defecto del nodo. Apagó el
    // de 1 h: se respeta lo que eligió.
    expect(config.nodes.reminders).toMatchObject({
      enabled: true,
      first_reminder: true,
      first_reminder_hours: 24,
      final_reminder: false,
      final_reminder_hours: 1,
      min_gap_hours: 8,
    })
    // El resto queda con los valores por defecto.
    expect(config.nodes.scheduling).toEqual(defaultAssistantConfig().nodes.scheduling)
  })

  it('sin datos anteriores = valores por defecto; automatización apagada = nodo apagado', () => {
    const none = assistantConfigFromLegacy({ botPrompt: null, botGreeting: null, reminders: null })
    expect(none.config).toEqual(defaultAssistantConfig())
    const off = assistantConfigFromLegacy(legacy({ reminders: { enabled: false, config: {} } }))
    expect(off.config.nodes.reminders.enabled).toBe(false)
  })

  it('textos que pasan del tope se cortan (sin partir un emoji) y se avisa', () => {
    const { config, notices } = assistantConfigFromLegacy(
      legacy({ botPrompt: `${'a'.repeat(3999)}😀 y más`, botGreeting: 'h'.repeat(700) }),
    )
    expect(notices).toEqual(['legacy_prompt_truncated', 'legacy_greeting_truncated'])
    expect(config.nodes.rules.extra_instructions).toBe('a'.repeat(3999))
    expect(config.nodes.welcome.greeting_guide).toHaveLength(600)
  })
})

describe('lectura de documentos guardados', () => {
  it('schema_version 0 (siembra) se convierte con la misma regla', () => {
    const doc = assistantLegacySeedDoc(legacy())
    expect(doc).toEqual({
      schema_version: 0,
      legacy: {
        bot_prompt: 'Somos Andina. Atiende con calidez.',
        bot_greeting: 'Hola, soy el asistente de Andina',
        reminders: { enabled: true, config: { remind_24h: true, remind_1h: false } },
      },
    })
    expect(parseAssistantConfig(doc)).toEqual(assistantConfigFromLegacy(legacy()))
    // JSON (como sale de la base): mismo resultado.
    expect(parseAssistantConfig(JSON.parse(JSON.stringify(doc))).config).toEqual(
      assistantConfigFromLegacy(legacy()).config,
    )
  })

  it('schema_version 1 → 2: se conserva lo guardado salvo el álbum automático; sin versión se asume la actual', () => {
    const v1 = { schema_version: 1, nodes: { search: { max_properties: 2, auto_album: true } } }
    const search = parseAssistantConfig(v1).config.nodes.search
    expect(search).toMatchObject({
      max_properties: 2,
      auto_album: false,
      list_max: 10,
      media_per_property: 3,
      media_per_turn: 5,
    })
    // En v2 el álbum lo decide la inmobiliaria: si lo enciende, queda encendido.
    const v2 = { schema_version: 2, nodes: { search: { auto_album: true } } }
    expect(parseAssistantConfig(v2).config.nodes.search.auto_album).toBe(true)
    expect(upgradeAssistantConfig({ nodes: {} }).doc).toEqual({ nodes: {}, schema_version: 5 })
    expect(upgradeAssistantConfig(null).doc).toEqual({})
  })

  it('schema_version 2 → 3: remind_24h/remind_1h pasan a los recordatorios con horas, sin perder lo elegido', () => {
    const v2 = {
      schema_version: 2,
      nodes: {
        reminders: {
          enabled: true,
          remind_24h: false,
          ask_confirmation: false,
          remind_1h: true,
          no_show_minutes: 45,
        },
      },
    }
    const { doc } = upgradeAssistantConfig(v2)
    const reminders = (doc as { nodes: { reminders: Record<string, unknown> } }).nodes.reminders
    // Sin alias: los nombres viejos ya no están en el documento.
    expect(reminders).not.toHaveProperty('remind_24h')
    expect(reminders).not.toHaveProperty('remind_1h')
    const r = parseAssistantConfig(v2)
    expect(r.notices).toEqual([])
    expect(r.config.schema_version).toBe(5)
    // Personalizado (apagó el primero y el SÍ/NO): la migración no lo toca.
    expect(r.config.nodes.reminders).toEqual({
      enabled: true,
      first_reminder: false,
      first_reminder_hours: 24,
      ask_confirmation: false,
      // «Reprogramar» en la confirmación, apagado por defecto.
      offer_reschedule: false,
      final_reminder: true,
      final_reminder_hours: 1,
      min_gap_hours: 8,
      final_min_gap_minutes: 60,
      decline_cancels: false,
      unconfirmed_alert: true,
      unconfirmed_alert_minutes: 30,
      no_show_minutes: 45,
      no_show_alert_after: 2,
      late_cancel_notify: 'advisor_and_admin',
    })
    // Un v2 sin el nodo guardado (24 h y 1 h encendidos, sin tocar) pasa a los valores
    // por defecto nuevos: solo el final, 1 h antes.
    expect(
      parseAssistantConfig({ schema_version: 2, nodes: {} }).config.nodes.reminders,
    ).toMatchObject({
      first_reminder: false,
      final_reminder: true,
      final_reminder_hours: 1,
    })
    // Un documento ya en v3 no se toca: las horas que eligió el admin quedan.
    const v3 = { schema_version: 3, nodes: { reminders: { final_reminder_hours: 3 } } }
    expect(parseAssistantConfig(v3).config.nodes.reminders.final_reminder_hours).toBe(3)
  })

  it('schema_version 3 → 4: reply_wait_seconds pasa a la ventana mínimo/máximo/tope, sin alias', () => {
    const rulesOf = (raw: unknown) =>
      (upgradeAssistantConfig(raw).doc as { nodes: { rules: Record<string, unknown> } }).nodes.rules
    const saved = rulesOf({ schema_version: 3, nodes: { rules: { reply_wait_seconds: 6 } } })
    expect(saved).not.toHaveProperty('reply_wait_seconds')
    expect(saved).toMatchObject({
      reply_wait_min_seconds: 6,
      reply_wait_max_seconds: 8,
      reply_wait_cap_seconds: 20,
    })
    // Sin el campo guardado: lo que veía el admin en v3 (3 s), no el nuevo valor por defecto.
    expect(parseAssistantConfig({ schema_version: 3, nodes: {} }).config.nodes.rules).toMatchObject(
      {
        reply_wait_min_seconds: 3,
        reply_wait_max_seconds: 8,
        reply_wait_cap_seconds: 20,
      },
    )
    // Un mínimo alto sube el máximo y el tope para que la ventana siga siendo válida.
    const high = parseAssistantConfig({
      schema_version: 3,
      nodes: { rules: { reply_wait_seconds: 30 } },
    })
    expect(high.notices).toEqual([])
    expect(high.config.nodes.rules).toMatchObject({
      reply_wait_min_seconds: 30,
      reply_wait_max_seconds: 30,
      reply_wait_cap_seconds: 30,
    })
    // Configuración nueva: 8 / 20 / 45 (tiempos reales de los chats; antes 5 / 8 / 20).
    expect(parseAssistantConfig({ nodes: {} }).config.nodes.rules).toMatchObject({
      reply_wait_min_seconds: 8,
      reply_wait_max_seconds: 20,
      reply_wait_cap_seconds: 45,
    })
  })

  it('nunca lanza: campos inválidos vuelven a su valor por defecto con aviso', () => {
    const r = parseAssistantConfig({
      schema_version: 1,
      nodes: { search: { max_properties: 99, auto_album: false }, memory: 'x' },
    })
    expect(r.notices).toEqual(['invalid_fields_reset'])
    expect(r.config.nodes.search.max_properties).toBe(3)
    expect(r.config.nodes.search.auto_album).toBe(false)
    expect(r.config.nodes.memory.depth).toBe('normal')
  })

  it('una regla entre nodos rota restablece ese nodo', () => {
    const r = parseAssistantConfig({
      nodes: { scheduling: { horizon_days: 1, late_cancel_hours: 24, buffer_minutes: 30 } },
    })
    expect(r.notices).toEqual(['invalid_fields_reset'])
    expect(r.config.nodes.scheduling).toEqual(defaultAssistantConfig().nodes.scheduling)
  })

  it('basura total → configuración por defecto', () => {
    expect(parseAssistantConfig('nada').config).toEqual(defaultAssistantConfig())
    expect(parseAssistantConfig([1, 2]).config).toEqual(defaultAssistantConfig())
  })
})
