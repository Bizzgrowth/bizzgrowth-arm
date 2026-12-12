import {
  assistantConfigSchema,
  assistantRuntimeSchema,
  defaultAssistantConfig,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { compileRuntime, enabledTools, tenantProfile } from '../../../src/modules/assistant/compile'
import { teamHours } from '../../../src/modules/assistant/hours'
import type { TenantInfo } from '../../../src/modules/messaging/store'

/*
 * `compileRuntime` (bloque `assistant_config` de /agent/run) y el horario del
 * equipo (nodo Horario): funciones puras, sin base de datos.
 */

const info: TenantInfo = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Andina Propiedades',
  slug: 'andina',
  botPrompt: 'texto viejo',
  settings: tenantSettingsSchema.parse({}),
  rawSettings: {},
}

const withNodes = (nodes: Record<string, unknown>) => assistantConfigSchema.parse({ nodes })

describe('herramientas por nodo', () => {
  it('por defecto: todas; agendamiento apagado quita las de citas (y la confirmación)', () => {
    expect(enabledTools(defaultAssistantConfig())).toEqual([
      'buscar_propiedades',
      'ver_propiedad',
      'info_inmobiliaria',
      'enviar_media',
      'actualizar_lead',
      'consultar_historial',
      'crear_escalacion',
      'pausar_conversacion',
      'sin_respuesta',
      // con el nodo Conocimiento encendido (por defecto).
      'buscar_conocimiento',
      // con la detección de spam encendida (por defecto).
      'marcar_spam',
      'consultar_disponibilidad',
      'solicitar_cita',
      'reprogramar_cita',
      'cancelar_cita',
      'confirmar_asistencia',
    ])
    const off = enabledTools(withNodes({ scheduling: { enabled: false } }))
    expect(off).not.toContain('solicitar_cita')
    expect(off).not.toContain('consultar_disponibilidad')
    expect(off).not.toContain('confirmar_asistencia')
    expect(off).toContain('crear_escalacion')
    // la ficha, la información pública y la pausa propia no dependen de ningún nodo;     // tampoco «sin respuesta».
    for (const tool of [
      'ver_propiedad',
      'info_inmobiliaria',
      'pausar_conversacion',
      'sin_respuesta',
    ]) {
      expect(off).toContain(tool)
    }
  })

  it('Sin el nodo Conocimiento no hay buscar_conocimiento', () => {
    expect(enabledTools(withNodes({ knowledge: { enabled: false } }))).not.toContain(
      'buscar_conocimiento',
    )
  })

  it('Sin detección de spam (nodo Reglas) no hay marcar_spam', () => {
    expect(enabledTools(withNodes({ rules: { spam_protection: false } }))).not.toContain(
      'marcar_spam',
    )
  })

  it('sin reprogramar ni cancelar, y sin pedir confirmación', () => {
    const tools = enabledTools(
      withNodes({
        scheduling: { allow_reschedule: false, allow_cancel: false },
        reminders: { ask_confirmation: false },
      }),
    )
    expect(tools).toContain('solicitar_cita')
    expect(tools).not.toContain('reprogramar_cita')
    expect(tools).not.toContain('cancelar_cita')
    expect(tools).not.toContain('confirmar_asistencia')
  })
})

describe('compileRuntime', () => {
  it('produce un bloque válido del contrato con límites, temperatura y catálogo', () => {
    const cfg = withNodes({
      search: { max_properties: 2 },
      memory: { depth: 'wide' },
      knowledge: { max_context_chars: 1500 },
      style: { creativity: 5 },
    })
    const out = compileRuntime(cfg, {
      version: { id: null, number: null, mode: 'draft' },
      info,
      publicAppUrl: 'https://app.ejemplo.co/',
      now: new Date('2026-11-23T15:00:00Z'),
    })
    expect(assistantRuntimeSchema.parse(out)).toEqual(out)
    expect(out.limits).toEqual({
      max_properties: 2,
      rag_max_chars: 1500,
      history_token_budget: 24000,
      history_max_messages: 120,
    })
    // los umbrales del antiabuso y la espera de respuesta son de la API: no viajan a la IA.
    expect(Object.keys(out.nodes.rules).sort()).toEqual([
      'enabled',
      'extra_instructions',
      'never_say',
      'out_of_scope',
    ])
    expect(out.model.temperature).toBe(1)
    expect(out.catalog).toEqual({
      list_url: 'https://app.ejemplo.co/p/andina',
      property_url: 'https://app.ejemplo.co/p/andina/propiedades/{id}',
    })
  })

  it('conocimiento apagado → sin contexto de RAG', () => {
    const out = compileRuntime(withNodes({ knowledge: { enabled: false } }), {
      version: { id: null, number: null, mode: 'default' },
      info,
      publicAppUrl: 'https://app.ejemplo.co',
      now: new Date(),
    })
    expect(out.limits.rag_max_chars).toBe(0)
  })

  it('perfil: el saludo sale de la configuración (nunca de las columnas viejas)', () => {
    const p = tenantProfile(
      { ...info, settings: { ...info.settings, bot_greeting: 'viejo' } },
      withNodes({ welcome: { greeting_guide: 'Hola, soy Sofi' } }),
      'https://app.ejemplo.co',
    )
    expect(p).toMatchObject({
      name: 'Andina Propiedades',
      greeting: 'Hola, soy Sofi',
      catalog_url: 'https://app.ejemplo.co/p/andina',
      privacy_policy_url: 'https://app.ejemplo.co/privacy',
    })
    expect(tenantProfile(info, defaultAssistantConfig(), 'https://x.co').greeting).toBeNull()
  })
})

describe('horario del equipo (zona del tenant, festivos de Colombia)', () => {
  const hours = { start: '08:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }
  const base = { workingHours: hours, timezone: 'America/Bogota', country: 'CO' }

  it('lunes 10:00 en Bogotá (15:00 UTC) está abierto; 19:00 cerrado', () => {
    // es lunes.
    expect(
      teamHours({ ...base, holidaysClosed: true }, new Date('2026-11-23T15:00:00Z')).open_now,
    ).toBe(true)
    expect(
      teamHours({ ...base, holidaysClosed: true }, new Date('2026-11-24T00:30:00Z')).open_now,
    ).toBe(false)
  })

  it('domingos y festivos cerrados en los próximos 14 días (8 de diciembre)', () => {
    const r = teamHours({ ...base, holidaysClosed: true }, new Date('2026-12-01T15:00:00Z'))
    expect(r.closed_dates).toEqual(['2026-12-06', '2026-12-08', '2026-12-13'])
    const sin = teamHours({ ...base, holidaysClosed: false }, new Date('2026-12-01T15:00:00Z'))
    expect(sin.closed_dates).toEqual(['2026-12-06', '2026-12-13'])
    // El festivo de hoy: cerrado aunque sea día laboral y esté en horario.
    expect(
      teamHours({ ...base, holidaysClosed: true }, new Date('2026-12-08T15:00:00Z')).open_now,
    ).toBe(false)
  })

  it('fuera de Colombia no aplica festivos colombianos', () => {
    const r = teamHours(
      { ...base, country: 'MX', holidaysClosed: true },
      new Date('2026-12-01T15:00:00Z'),
    )
    expect(r.closed_dates).toEqual(['2026-12-06', '2026-12-13'])
  })
})
