import { describe, expect, it } from 'vitest'
import {
  cancelledStaffText,
  lateCancelStaffText,
  newAppointmentText,
  ownerConfirmedStaffText,
  rescheduledStaffText,
  staffContact,
  staffNotes,
} from '../../../../src/modules/messaging/appointments/staff-text'
import type { AppointmentDetail } from '../../../../src/modules/messaging/appointments/store'

/*
 * formato del aviso de cita al equipo: estado, quién
 * la agendó, notas sin repetir y los enlaces (la propiedad PRIMERO, por la vista previa).
 */

const lead = (over: Partial<AppointmentDetail['lead']> = {}): AppointmentDetail['lead'] => ({
  id: 'l1',
  name: 'Laura Gómez',
  phone: null,
  address: null,
  email: null,
  channel: 'whatsapp',
  channelUserId: null,
  channelHandle: null,
  contactChannelId: null,
  ...over,
})

describe('aviso de cita al equipo', () => {
  it('contacto: celular, @usuario o cómo escribirle si WhatsApp lo ocultó', () => {
    expect(staffContact(lead({ phone: '+573001234567' }))).toBe('+573001234567')
    expect(staffContact(lead({ channelHandle: '@laura' }))).toBe('@laura')
    expect(staffContact(lead())).toBe('WhatsApp no comparte su número: escríbele desde el chat')
    expect(staffContact(lead({ channel: 'instagram', channelHandle: '@laura' }))).toBe(
      'Instagram @laura',
    )
  })

  it('las notas no repiten el nombre ni la propiedad', () => {
    expect(
      staffNotes(
        'Laura Gómez, cédula 1000899217. Visita Apartamento 101, Edificio Mirador del Parque.',
        'Laura Gómez',
      ),
    ).toBe('cédula 1000899217')
    expect(staffNotes(null, 'Ana')).toBe('sin notas')
    expect(staffNotes('Viene con su esposo.', 'Ana')).toBe('Viene con su esposo')
  })

  it('el texto completo: estado, quién la agendó y la propiedad antes que el chat', () => {
    const text = newAppointmentText({
      detail: {
        appt: { status: 'scheduled', notes: 'Laura Gómez, cédula 123456.' },
        lead: lead(),
      } as unknown as AppointmentDetail,
      title: 'Apartamento 101 · Chía',
      when: 'lunes 30 de noviembre, 2:30 p. m.',
      source: 'bot',
      links: {
        propertyUrl: 'https://x.test/p/horizonte/propiedades/1',
        chatUrl: 'https://x.test/bandeja?c=9',
      },
    })
    expect(text).toContain('📌 *Estado:* pendiente de confirmar')
    expect(text).toContain('🤖 *Agendada por:* Empleado IA')
    expect(text).toContain('📝 *Notas:* cédula 123456')
    expect(text.indexOf('propiedades/1')).toBeLessThan(text.indexOf('bandeja?c=9'))
  })
})

/*
 * SIN plantilla propia, cada aviso sale EXACTAMENTE como se armaba a mano antes de poder
 * editarlos. Estas cadenas son las de entonces (no se generan con el mismo código).
 */
describe('los textos de siempre no cambian (sin plantilla propia)', () => {
  const links = {
    propertyUrl: 'https://x.test/p/horizonte/propiedades/1',
    chatUrl: 'https://x.test/b?c=9',
  }
  const noLinks = { propertyUrl: null, chatUrl: null }
  const block =
    '\n\n🔗 Ver la propiedad:\nhttps://x.test/p/horizonte/propiedades/1\n\n💬 Abrir el chat en el CRM:\nhttps://x.test/b?c=9'
  const l = lead({ phone: '+573001234567' })

  it('cita nueva (con y sin enlaces)', () => {
    const detail = {
      appt: { status: 'confirmed', notes: null },
      lead: l,
    } as unknown as AppointmentDetail
    const head =
      '📅 *Nueva cita agendada*\n\n👤 *Cliente:* Laura Gómez (+573001234567)\n🏠 *Propiedad:* Apto 101\n🕐 *Fecha:* lunes, 2:30 p. m.\n📌 *Estado:* confirmada\n🤖 *Agendada por:* el equipo\n📝 *Notas:* sin notas'
    const p = { detail, title: 'Apto 101', when: 'lunes, 2:30 p. m.', source: 'manual' as const }
    expect(newAppointmentText({ ...p, links })).toBe(head + block)
    expect(newAppointmentText({ ...p, links: noLinks })).toBe(head)
    expect(newAppointmentText({ ...p, links: { propertyUrl: null, chatUrl: links.chatUrl } })).toBe(
      `${head}\n\n💬 Abrir el chat en el CRM:\nhttps://x.test/b?c=9`,
    )
  })

  it('cita cancelada', () => {
    const head =
      '❌ *Cita cancelada*\n\n🏠 *Propiedad:* Apto 101\n🕐 *Fecha:* lunes, 2:30 p. m.\n👤 *Cliente:* Laura Gómez (+573001234567)\n📝 *Motivo:* el cliente pidió cambiarla'
    const p = {
      lead: l,
      title: 'Apto 101',
      when: 'lunes, 2:30 p. m.',
      reason: 'el cliente pidió cambiarla',
    }
    expect(cancelledStaffText({ ...p, links })).toBe(head + block)
    expect(cancelledStaffText({ ...p, links: noLinks })).toBe(head)
  })

  it('cita reprogramada (por el cliente y por el equipo)', () => {
    const p = {
      lead: l,
      title: 'Apto 101',
      before: 'lunes 1',
      when: 'martes 2',
      state: 'Pendiente de confirmar.',
      links,
    }
    expect(rescheduledStaffText({ ...p, byClient: true })).toBe(
      `🔁 Cita reprogramada por el cliente desde el chat: Laura Gómez (+573001234567) — *Apto 101*. Antes: lunes 1. Ahora: martes 2. Pendiente de confirmar.${block}`,
    )
    expect(rescheduledStaffText({ ...p, byClient: false, links: noLinks })).toBe(
      '🔁 Cita reprogramada: Laura Gómez (+573001234567) — *Apto 101*. Antes: lunes 1. Ahora: martes 2. Pendiente de confirmar.',
    )
  })

  it('propietario confirmó y cancelación tardía', () => {
    expect(ownerConfirmedStaffText({ lead: l, title: 'Apto 101', when: 'martes 2', links })).toBe(
      `✅ El propietario confirmó la visita de Laura Gómez (+573001234567) a *Apto 101* el martes 2.${block}`,
    )
    const p = { lead: l, title: 'Apto 101', when: 'martes 2', reason: 'viaje' }
    expect(lateCancelStaffText({ ...p, by: 'owner' })).toBe(
      '⚠️ Cancelación tardía: El propietario canceló la visita a *Apto 101* del martes 2 (+573001234567). Motivo: viaje.',
    )
    expect(lateCancelStaffText({ ...p, by: 'client' })).toContain('Laura Gómez canceló la visita')
  })

  it('con plantilla propia usa la de la inmobiliaria', () => {
    expect(
      cancelledStaffText({
        lead: l,
        title: 'Apto 101',
        when: 'lunes',
        reason: 'x',
        links,
        template: 'Se cayó {inmueble} el {fecha} de {cliente}\n{enlace_chat}',
      }),
    ).toBe('Se cayó Apto 101 el lunes de Laura Gómez\nhttps://x.test/b?c=9')
  })
})
