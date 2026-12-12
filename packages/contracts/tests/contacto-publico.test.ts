import { describe, expect, it } from 'vitest'
import {
  partnerRequestApproveSchema,
  publicContactOf,
  publicSettingsPatchSchema,
  tenantUpdateSchema,
} from '../src'

describe('contacto público de la inmobiliaria', () => {
  it('gana el WhatsApp; si no hay, el teléfono; sin número válido, null', () => {
    expect(
      publicContactOf({ whatsapp_contact: '+573001234567', contact_phone: '+576044445566' }),
    ).toEqual({ phone: '+573001234567', channel: 'whatsapp' })
    expect(publicContactOf({ whatsapp_contact: null, contact_phone: '+576044445566' })).toEqual({
      phone: '+576044445566',
      channel: 'phone',
    })
    expect(publicContactOf({ whatsapp_contact: '3001234567' })).toBeNull()
    expect(publicContactOf({ whatsapp_contact: '', contact_phone: 'abc' })).toBeNull()
    expect(publicContactOf(null)).toBeNull()
    expect(publicContactOf({})).toBeNull()
  })

  it('el parche de publicSettings no rellena claves ausentes ni acepta números inválidos', () => {
    expect(publicSettingsPatchSchema.parse({ city: 'Cali' })).toEqual({ city: 'Cali' })
    expect(publicSettingsPatchSchema.safeParse({ contact_phone: '123' }).success).toBe(false)
    expect(
      tenantUpdateSchema.parse({ publicSettings: { contact_phone: '+576044445566' } }),
    ).toEqual({ publicSettings: { contact_phone: '+576044445566' } })
  })

  it('aprobar una solicitud exige el número de contacto y lo normaliza', () => {
    const base = {
      tenantName: 'Altos',
      slug: 'altos',
      city: 'Cali',
      portalEnabled: true,
      adminFullName: 'Ana Ruiz',
      adminEmail: 'ana@altos.test',
    }
    expect(partnerRequestApproveSchema.safeParse(base).success).toBe(false)
    expect(partnerRequestApproveSchema.safeParse({ ...base, contactNumber: '12' }).success).toBe(
      false,
    )
    expect(
      partnerRequestApproveSchema.parse({ ...base, contactNumber: '300 123 4567' }),
    ).toMatchObject({ contactNumber: '+573001234567', contactIsWhatsapp: true })
  })
})
