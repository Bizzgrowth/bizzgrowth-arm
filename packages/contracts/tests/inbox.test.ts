import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_RESUME_HOURS,
  assistantResumeSchema,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  inboxQuerySchema,
  STALE_CONVERSATION_HOURS,
  tenantUpdateSchema,
} from '../src'

describe('los chats no desaparecen por inactividad', () => {
  it('la Bandeja muestra todas por defecto; open y closed son filtros opcionales', () => {
    expect(inboxQuerySchema.parse({}).status).toBe('all')
    expect(inboxQuerySchema.safeParse({ status: 'closed' }).success).toBe(true)
    expect(inboxQuerySchema.safeParse({ status: 'otra' }).success).toBe(false)
  })

  it('horas para marcar «Cerrada»: 24 por defecto, 1–720, editable por parche', () => {
    expect(INBOX_MEDIA_SETTINGS_DEFAULTS.stale_conversation_hours).toBe(24)
    expect(STALE_CONVERSATION_HOURS).toEqual({ min: 1, max: 720, default: 24 })
    const patch = (h: unknown) =>
      tenantUpdateSchema.safeParse({ settings: { inbox: { stale_conversation_hours: h } } })
    expect(patch(1).success).toBe(true)
    expect(patch(720).success).toBe(true)
    expect(patch(0).success).toBe(false)
    expect(patch(721).success).toBe(false)
    expect(patch(1.5).success).toBe(false)
  })
})

describe('turno al devolverle el control al Empleado IA', () => {
  it('antigüedad máxima del mensaje pendiente: 24 h por defecto, 1–168, editable por parche', () => {
    expect(INBOX_MEDIA_SETTINGS_DEFAULTS.assistant_resume_max_hours).toBe(24)
    expect(ASSISTANT_RESUME_HOURS).toEqual({ min: 1, max: 168, default: 24 })
    const patch = (h: unknown) =>
      tenantUpdateSchema.safeParse({ settings: { inbox: { assistant_resume_max_hours: h } } })
    expect(patch(48).success).toBe(true)
    expect(patch(0).success).toBe(false)
    expect(patch(169).success).toBe(false)
    expect(patch(2.5).success).toBe(false)
  })

  it('la decisión que recibe el panel', () => {
    expect(assistantResumeSchema.parse({ action: 'stale', reason: null, hours: 30 })).toEqual({
      action: 'stale',
      reason: null,
      hours: 30,
    })
    expect(
      assistantResumeSchema.safeParse({ action: 'none', reason: 'escalation_open', hours: null })
        .success,
    ).toBe(true)
    expect(
      assistantResumeSchema.safeParse({ action: 'later', reason: null, hours: 1 }).success,
    ).toBe(false)
  })
})
