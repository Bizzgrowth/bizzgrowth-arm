import { describe, expect, it } from 'vitest'
import {
  AI_ALERT_TENANT_DEFAULT_TOPICS,
  AI_ALERT_TENANT_TOPICS,
  aiAlertTargetInputSchema,
  COPILOT_ACTION_KINDS,
  COPILOT_OWNER_FIELDS,
  COPILOT_PROPERTY_FIELD_KEYS,
  COPILOT_QUERY_KINDS,
  copilotMemberInputSchema,
  copilotMemberUpdateSchema,
  isCopilotOwnerField,
  isCopilotPropertyField,
  normalizeLid,
  ownerUpdateSchema,
} from '../src'

/* contratos del copiloto del equipo (personas autorizadas, tema y campos editables). */

describe('personas autorizadas', () => {
  it('normaliza el celular a E.164 y exige celular o LID', () => {
    const ok = copilotMemberInputSchema.parse({ name: 'Laura', phone: '300 111 0001' })
    expect(ok).toMatchObject({ phone: '+573001110001', status: 'authorized', canEdit: false })
    expect(copilotMemberInputSchema.safeParse({ name: 'Sin datos' }).success).toBe(false)
    expect(copilotMemberInputSchema.safeParse({ name: 'Mal', phone: '12' }).success).toBe(false)
    expect(copilotMemberInputSchema.parse({ name: 'Oculto', lid: '15550001111@lid' }).lid).toBe(
      '15550001111',
    )
  })

  it('LID: solo dígitos; con sufijo y dispositivo se limpia', () => {
    expect(normalizeLid('15550001111:12@lid')).toBe('15550001111')
    expect(normalizeLid('abc')).toBeNull()
  })

  it('el parche no acepta campos desconocidos ni vacío', () => {
    expect(copilotMemberUpdateSchema.safeParse({}).success).toBe(false)
    expect(copilotMemberUpdateSchema.safeParse({ role: 'admin' }).success).toBe(false)
    expect(copilotMemberUpdateSchema.parse({ status: 'excluded' })).toEqual({ status: 'excluded' })
  })
})

describe('tema «Copiloto del equipo»', () => {
  it('se ofrece a la inmobiliaria pero no se marca por defecto', () => {
    expect(AI_ALERT_TENANT_TOPICS).toContain('copilot')
    expect(AI_ALERT_TENANT_DEFAULT_TOPICS).not.toContain('copilot')
    const t = aiAlertTargetInputSchema.parse({ kind: 'group', value: '120363000000000001@g.us' })
    expect(t.topics).not.toContain('copilot')
  })
})

describe('campos editables por WhatsApp', () => {
  it('los del formulario, sin fotos, videos, propietario por id ni coordenadas', () => {
    expect(COPILOT_PROPERTY_FIELD_KEYS).toEqual(
      expect.arrayContaining(['bedrooms', 'price', 'status', 'description', 'amenities']),
    )
    for (const k of ['images', 'videos', 'assistantMedia', 'ownerId', 'latitude', 'currency']) {
      expect(isCopilotPropertyField(k)).toBe(false)
    }
  })
})

describe('citas, leads y propietarios', () => {
  it('acciones con SÍ y consultas sin SÍ, sin nombres repetidos entre las dos listas', () => {
    expect(COPILOT_ACTION_KINDS).toEqual(
      expect.arrayContaining([
        'create_appointment',
        'reschedule_appointment',
        'cancel_appointment',
        'confirm_appointment',
        'set_lead_status',
        'assign_lead',
        'add_lead_note',
        'edit_owner',
      ]),
    )
    expect(COPILOT_QUERY_KINDS).toEqual([
      'list_appointments',
      'lead_details',
      'owner_details',
      'change_history',
      'list_leads',
      'stats',
      'property_details',
      'inbox_activity',
      'assistant_photos',
      'show_settings',
      // imágenes con IA (vista previa sin SÍ), análisis, versiones y mosaico.
      'edit_image',
      'create_image',
      'analyze_image',
      'suggest_image_prompt',
      'image_versions',
      'photo_sheet',
      // video para estados / reels.
      'make_video',
      // búsqueda en internet con fuentes (solo el equipo, apagada por defecto).
      'web_search',
    ])
    const both = COPILOT_QUERY_KINDS.filter((k) =>
      (COPILOT_ACTION_KINDS as readonly string[]).includes(k),
    )
    expect(both).toEqual([])
  })

  it('campos del propietario: los del formulario del panel y su misma validación', () => {
    const sample: Record<string, unknown> = {
      name: 'Carlos Pérez',
      phone: '+573001234567',
      email: 'c@x.co',
      contactPreference: ['call'],
      availabilityNotes: 'Tardes',
      requiresVisitApproval: true,
    }
    // Cada campo editable por WhatsApp existe en el esquema del panel (no se descarta al validar).
    for (const k of Object.keys(COPILOT_OWNER_FIELDS)) {
      expect(ownerUpdateSchema.parse({ [k]: sample[k] })).toEqual({ [k]: sample[k] })
    }
    expect(isCopilotOwnerField('phone')).toBe(true)
    for (const k of ['document', 'contactPhones', 'id', 'tenantId']) {
      expect(isCopilotOwnerField(k)).toBe(false)
    }
    expect(ownerUpdateSchema.safeParse({ phone: '12' }).success).toBe(false)
    expect(ownerUpdateSchema.parse({ email: 'c@x.co' })).toEqual({ email: 'c@x.co' })
  })
})
