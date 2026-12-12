import {
  API_KEY_SCOPES,
  APPOINTMENT_STATUSES,
  AUDIT_ACTOR_TYPES,
  AUTOMATION_TYPES,
  CONTACT_PREFERENCES,
  CONVERSATION_STATUSES,
  DASHBOARD_CHAT_ROLES,
  DOCUMENT_STATUSES,
  ESCALATION_CATEGORIES,
  ESCALATION_HISTORY_ACTIONS,
  ESCALATION_ORIGINS,
  ESCALATION_PRIORITIES,
  ESCALATION_REASON_CODES,
  ESCALATION_STATUSES,
  INTEGRATION_KINDS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_URGENCIES,
  MESSAGE_ROLES,
  MONITOR_STEP_STATUSES,
  MONITOR_STEPS,
  MONITOR_TEST_RUN_STATUSES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_RECIPIENT_TYPES,
  NOTIFICATION_RELATED_TYPES,
  NOTIFICATION_STATUSES,
  OPERATION_TYPES,
  PENDING_FAILURE_TYPES,
  PENDING_ROLES,
  PENDING_STATUSES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  SUBSCRIPTION_STATUSES,
  TENANT_PLANS,
  USER_ROLES,
  WHATSAPP_CHANNEL_STATUSES,
  WHATSAPP_PROVIDERS,
} from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import * as L from '../../src/lib/labels'

const CASES: [string, readonly string[], Readonly<Record<string, string>>][] = [
  ['USER_ROLES', USER_ROLES, L.ROLE_LABELS],
  ['TENANT_PLANS', TENANT_PLANS, L.PLAN_LABELS],
  ['PROPERTY_TYPES', PROPERTY_TYPES, L.PROPERTY_TYPE_LABELS],
  ['OPERATION_TYPES', OPERATION_TYPES, L.OPERATION_LABELS],
  ['OPERATION_TYPES (lead)', OPERATION_TYPES, L.LEAD_OPERATION_LABELS],
  ['PROPERTY_STATUSES', PROPERTY_STATUSES, L.PROPERTY_STATUS_LABELS],
  ['LEAD_STATUSES', LEAD_STATUSES, L.LEAD_STATUS_LABELS],
  ['LEAD_SOURCES', LEAD_SOURCES, L.LEAD_SOURCE_LABELS],
  ['CONVERSATION_STATUSES', CONVERSATION_STATUSES, L.CONVERSATION_STATUS_LABELS],
  ['MESSAGE_ROLES', MESSAGE_ROLES, L.MESSAGE_ROLE_LABELS],
  ['APPOINTMENT_STATUSES', APPOINTMENT_STATUSES, L.APPOINTMENT_STATUS_LABELS],
  ['ESCALATION_PRIORITIES', ESCALATION_PRIORITIES, L.ESCALATION_PRIORITY_LABELS],
  ['ESCALATION_STATUSES', ESCALATION_STATUSES, L.ESCALATION_STATUS_LABELS],
  ['ESCALATION_ORIGINS', ESCALATION_ORIGINS, L.ESCALATION_ORIGIN_LABELS],
  ['ESCALATION_CATEGORIES', ESCALATION_CATEGORIES, L.ESCALATION_CATEGORY_LABELS],
  ['ESCALATION_REASON_CODES', ESCALATION_REASON_CODES, L.ESCALATION_REASON_LABELS],
  ['ESCALATION_HISTORY_ACTIONS', ESCALATION_HISTORY_ACTIONS, L.ESCALATION_HISTORY_ACTION_LABELS],
  ['DOCUMENT_STATUSES', DOCUMENT_STATUSES, L.DOCUMENT_STATUS_LABELS],
  ['SUBSCRIPTION_STATUSES', SUBSCRIPTION_STATUSES, L.SUBSCRIPTION_STATUS_LABELS],
  ['AUTOMATION_TYPES', AUTOMATION_TYPES, L.AUTOMATION_TYPE_LABELS],
  ['NOTIFICATION_CHANNELS', NOTIFICATION_CHANNELS, L.NOTIFICATION_CHANNEL_LABELS],
  ['NOTIFICATION_RECIPIENT_TYPES', NOTIFICATION_RECIPIENT_TYPES, L.NOTIFICATION_RECIPIENT_LABELS],
  ['NOTIFICATION_RELATED_TYPES', NOTIFICATION_RELATED_TYPES, L.NOTIFICATION_RELATED_LABELS],
  ['NOTIFICATION_STATUSES', NOTIFICATION_STATUSES, L.NOTIFICATION_STATUS_LABELS],
  ['PENDING_FAILURE_TYPES', PENDING_FAILURE_TYPES, L.PENDING_FAILURE_LABELS],
  ['PENDING_ROLES', PENDING_ROLES, L.PENDING_ROLE_LABELS],
  ['PENDING_STATUSES', PENDING_STATUSES, L.PENDING_STATUS_LABELS],
  ['DASHBOARD_CHAT_ROLES', DASHBOARD_CHAT_ROLES, L.DASHBOARD_CHAT_ROLE_LABELS],
  ['WHATSAPP_PROVIDERS', WHATSAPP_PROVIDERS, L.WHATSAPP_PROVIDER_LABELS],
  ['WHATSAPP_CHANNEL_STATUSES', WHATSAPP_CHANNEL_STATUSES, L.WHATSAPP_CHANNEL_STATUS_LABELS],
  ['INTEGRATION_KINDS', INTEGRATION_KINDS, L.INTEGRATION_LABELS],
  ['AUDIT_ACTOR_TYPES', AUDIT_ACTOR_TYPES, L.AUDIT_ACTOR_LABELS],
  ['CONTACT_PREFERENCES', CONTACT_PREFERENCES, L.CONTACT_PREFERENCE_LABELS],
  ['LEAD_URGENCIES', LEAD_URGENCIES, L.LEAD_URGENCY_LABELS],
  ['API_KEY_SCOPES', API_KEY_SCOPES, L.API_KEY_SCOPE_LABELS],
  ['MONITOR_STEPS', MONITOR_STEPS, L.MONITOR_STEP_LABELS],
  ['MONITOR_STEP_STATUSES', MONITOR_STEP_STATUSES, L.MONITOR_STEP_STATUS_LABELS],
  ['MONITOR_TEST_RUN_STATUSES', MONITOR_TEST_RUN_STATUSES, L.MONITOR_TEST_RUN_STATUS_LABELS],
]

describe('mapas de etiquetas', () => {
  it.each(CASES)('%s: cada valor tiene una etiqueta legible', (_name, values, map) => {
    for (const v of values) {
      const text = map[v]
      expect(text, v).toBeTypeOf('string')
      expect(text?.trim(), v).not.toBe('')
      if (v.includes('_')) expect(text, v).not.toBe(v)
    }
    // Sin claves sobrantes: el mapa corresponde exactamente al enum.
    expect(Object.keys(map).sort()).toEqual([...values].sort())
  })

  it('distingue la operación del inmueble de la que busca el lead', () => {
    expect(L.OPERATION_LABELS.sale).toBe('Venta')
    expect(L.LEAD_OPERATION_LABELS.sale).toBe('Compra')
    expect(L.OPERATION_LABELS.rent).toBe('Arriendo')
  })
})

describe('humanizeCode', () => {
  it.each([
    ['cliente_solicita_humano', 'Cliente solicita humano'],
    ['send-whatsapp', 'Send whatsapp'],
    ['  IN_PROGRESS  ', 'In progress'],
    ['a__b', 'A b'],
    ['Queja', 'Queja'],
    ['', ''],
    ['   ', ''],
  ])('%j → %j', (input, expected) => {
    expect(L.humanizeCode(input)).toBe(expected)
  })

  it('tolera null/undefined', () => {
    expect(L.humanizeCode(null)).toBe('')
    expect(L.humanizeCode(undefined)).toBe('')
  })
})

describe('label', () => {
  it('usa el mapa y humaniza valores fuera del enum', () => {
    expect(L.label(L.OPERATION_LABELS, 'rent')).toBe('Arriendo')
    expect(L.label(L.LEAD_STATUS_LABELS, 'on_hold')).toBe('On hold')
    expect(L.label(L.LEAD_STATUS_LABELS, null)).toBe('')
    expect(L.label(L.LEAD_STATUS_LABELS, 'toString')).toBe('Tostring')
  })
})

describe('escalationReasonLabel', () => {
  it.each([
    ['user_request', 'Solicitud del cliente'],
    ['negotiation', 'Negociación de precio'],
    ['cliente_solicita_humano', 'El cliente pidió hablar con una persona'],
    ['mantenimiento', 'Mantenimiento'],
    ['queja', 'Queja'],
    ['viaje', 'Viaje'],
    ['manual', 'Escalación manual'],
    ['owner_unavailable', 'Propietario no disponible'],
    ['problema_con_arrendatario', 'Problema con arrendatario'],
    ['Fuga de agua en el baño principal', 'Fuga de agua en el baño principal'],
    ['  Corto circuito en el local ', 'Corto circuito en el local'],
    ['Inundación', 'Inundación'],
    ['USER_REQUEST', 'Solicitud del cliente'],
  ])('%j → %j', (input, expected) => {
    expect(L.escalationReasonLabel(input)).toBe(expected)
  })

  it('motivo vacío', () => {
    expect(L.escalationReasonLabel(null)).toBe('Sin motivo')
    expect(L.escalationReasonLabel('')).toBe('Sin motivo')
  })
})

describe('otros helpers', () => {
  it('amenityLabel: conocidas, claves libres y texto', () => {
    expect(L.amenityLabel('pets_allowed')).toBe('Acepta mascotas')
    expect(L.amenityLabel('zona_humeda')).toBe('Zona humeda')
    expect(L.amenityLabel('Wi-Fi')).toBe('Wi-Fi')
    expect(L.amenityLabel('aire acondicionado')).toBe('Aire acondicionado')
    expect(L.amenityLabel('')).toBe('')
  })

  it('monitorStepLabel cubre pasos fuera del enum', () => {
    expect(L.monitorStepLabel('agent_done')).toBe('Respuesta del agente IA')
    expect(L.monitorStepLabel('owner_reply')).toBe('Respuesta del propietario')
    expect(L.monitorStepLabel('no_reply')).toBe('El Empleado IA decidió no responder')
    expect(L.monitorStepLabel('nuevo_paso')).toBe('Nuevo paso')
  })
})
