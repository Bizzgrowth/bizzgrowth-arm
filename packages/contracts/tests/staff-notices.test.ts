import { describe, expect, it } from 'vitest'
import {
  notificationSettingsPatchSchema,
  renderStaffNotice,
  STAFF_NOTICE_DEFAULTS,
  STAFF_NOTICE_KEYS,
  STAFF_NOTICE_VARIABLES,
  staffNoticeSample,
  tenantSettingsSchema,
  unknownStaffNoticeVariables,
} from '../src'

/* textos de los avisos al equipo: variables, reglas de armado y validación al guardar. */

describe('plantillas de los avisos al equipo', () => {
  it('cada plantilla de siempre solo usa variables que su aviso tiene', () => {
    for (const key of STAFF_NOTICE_KEYS) {
      expect(unknownStaffNoticeVariables(key, STAFF_NOTICE_DEFAULTS[key])).toEqual([])
    }
  })

  it('con los valores de ejemplo no queda ninguna {variable} sin reemplazar', () => {
    for (const key of STAFF_NOTICE_KEYS) {
      const text = renderStaffNotice(key, null, staffNoticeSample(key))
      expect(text).not.toMatch(/\{[a-z_]+\}/)
      expect(text.length).toBeGreaterThan(20)
    }
  })

  it('sin plantilla (o vacía) sale la de siempre', () => {
    const v = staffNoticeSample('appointment_cancelled')
    const base = renderStaffNotice('appointment_cancelled', null, v)
    expect(renderStaffNotice('appointment_cancelled', '', v)).toBe(base)
    expect(renderStaffNotice('appointment_cancelled', '   \n ', v)).toBe(base)
    expect(base.startsWith('❌ *Cita cancelada*')).toBe(true)
  })

  it('una línea con todas sus variables vacías se omite junto con su rótulo', () => {
    const tpl = 'Hola {cliente}\n\nVer la propiedad:\n{enlace_ficha}\n\nChat: {enlace_chat}\nFin'
    const full = { cliente: 'Ana', enlace_ficha: 'https://f', enlace_chat: 'https://c' }
    expect(renderStaffNotice('appointment_created', tpl, full)).toBe(
      'Hola Ana\n\nVer la propiedad:\nhttps://f\n\nChat: https://c\nFin',
    )
    expect(renderStaffNotice('appointment_created', tpl, { ...full, enlace_ficha: null })).toBe(
      'Hola Ana\n\nChat: https://c\nFin',
    )
    expect(renderStaffNotice('appointment_created', tpl, { cliente: 'Ana', enlace_chat: '' })).toBe(
      'Hola Ana\n\nFin',
    )
  })

  it('una variable vacía en medio de una línea no deja espacios ni signos sueltos', () => {
    const tpl = 'Cita reprogramada {reprogramada_por}: {cliente}.'
    const v = { cliente: 'Ana', reprogramada_por: '' }
    expect(renderStaffNotice('appointment_rescheduled', tpl, v)).toBe('Cita reprogramada: Ana.')
    expect(
      renderStaffNotice('appointment_rescheduled', tpl, {
        ...v,
        reprogramada_por: 'por el cliente',
      }),
    ).toBe('Cita reprogramada por el cliente: Ana.')
  })

  it('una variable de otro aviso queda tal cual y se detecta', () => {
    expect(
      renderStaffNotice(
        'appointment_late_cancel',
        'Cliente {cliente}, notas {notas}',
        staffNoticeSample('appointment_created'),
      ),
    ).toBe('Cliente Laura Gómez, notas {notas}')
    expect(unknownStaffNoticeVariables('appointment_late_cancel', '{cliente} {notas} {x}')).toEqual(
      ['notas', 'x'],
    )
  })

  it('cada variable declarada tiene nombre, ayuda y ejemplo', () => {
    for (const key of STAFF_NOTICE_KEYS) {
      for (const v of STAFF_NOTICE_VARIABLES[key]) {
        expect(v.name).toMatch(/^[a-z_]+$/)
        expect(v.label.length).toBeGreaterThan(3)
        expect(v.example.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('textos guardados en la configuración', () => {
  it('los ajustes traen {} por defecto (sin textos propios)', () => {
    expect(tenantSettingsSchema.parse({}).notifications.staff_texts).toEqual({})
  })

  it('acepta una plantilla válida y rechaza variables que el aviso no tiene', () => {
    const ok = notificationSettingsPatchSchema.safeParse({
      staff_texts: { appointment_cancelled: 'Se cayó {inmueble} ({fecha})' },
    })
    expect(ok.success).toBe(true)
    const bad = notificationSettingsPatchSchema.safeParse({
      staff_texts: { appointment_late_cancel: 'Notas: {notas}' },
    })
    expect(bad.success).toBe(false)
    expect(JSON.stringify(bad.error?.issues)).toContain('{notas}')
  })

  it('rechaza avisos desconocidos y textos demasiado largos', () => {
    expect(
      notificationSettingsPatchSchema.safeParse({ staff_texts: { inventado: 'x' } }).success,
    ).toBe(false)
    expect(
      notificationSettingsPatchSchema.safeParse({
        staff_texts: { appointment_created: 'a'.repeat(1501) },
      }).success,
    ).toBe(false)
  })

  it('el aviso «sin confirmar» lleva cliente, contacto, fecha y enlaces; editable', () => {
    expect(STAFF_NOTICE_KEYS).toContain('appointment_unconfirmed')
    const text = renderStaffNotice('appointment_unconfirmed', null, {
      cliente: 'Andrés Pérez Morales',
      contacto: 'WhatsApp no comparte su número: escríbele desde el chat',
      inmueble: 'Apartamento 404',
      fecha: 'jueves 3 de diciembre, 9:00 a. m.',
      enlace_ficha: 'https://x.co/p/1',
      enlace_chat: 'https://x.co/bandeja?c=1',
    })
    expect(text).toContain('Andrés Pérez Morales no ha confirmado su visita')
    expect(text).toContain('Apartamento 404')
    expect(text).toContain('escríbele desde el chat')
    expect(text).toContain('https://x.co/bandeja?c=1')
    expect(
      notificationSettingsPatchSchema.safeParse({
        staff_texts: { appointment_unconfirmed: '{cliente} sigue sin confirmar {fecha}' },
      }).success,
    ).toBe(true)
  })
})
