import { describe, expect, it } from 'vitest'
import {
  attendanceFromChoice,
  parseAttendanceReply,
} from '../../../../src/modules/messaging/appointments/attendance'

/* SÍ/NO al recordatorio de 24 h sin IA (botón o texto corto inequívoco). */

const ID = '11111111-2222-4333-8444-555555555555'

describe('parseAttendanceReply', () => {
  it('botones de la plantilla (appt_confirm / appt_decline con el id de la cita)', () => {
    expect(parseAttendanceReply(`appt_confirm:${ID}`, 'Sí, asistiré')).toEqual({
      response: 'yes',
      appointmentId: ID,
    })
    expect(parseAttendanceReply(`appt_decline:${ID}`, '')).toEqual({
      response: 'no',
      appointmentId: ID,
    })
    // Los botones del propietario no son del cliente.
    expect(parseAttendanceReply(`confirm:${ID}`, 'Confirmar visita')).toBeNull()
  })

  it('texto corto inequívoco (≤ 4 palabras, sin tildes ni signos)', () => {
    for (const t of ['Sí', 'si', 'SÍ!!', 'confirmo', 'Dale', 'listo 👍', 'claro que sí', '👍']) {
      expect(parseAttendanceReply(null, t)?.response, t).toBe('yes')
    }
    for (const t of ['No', 'no puedo', 'No podré ir', 'cancela', 'no voy a poder']) {
      expect(parseAttendanceReply(null, t)?.response, t).toBe('no')
    }
  })

  it('lo ambiguo lo resuelve la IA (confirmar_asistencia)', () => {
    for (const t of [
      'sí pero llego tarde',
      'no puedo el martes pero el jueves sí',
      'puede ser',
      'mañana te confirmo',
      'nose',
      '',
    ]) {
      expect(parseAttendanceReply(null, t), t).toBeNull()
    }
  })
})

describe('attendanceFromChoice (menú «Sí, voy» / «Reprogramar»)', () => {
  it('la opción elegida (botón, número o texto ya resueltos por el parseo de menús)', () => {
    expect(attendanceFromChoice(`menu:appt_confirm:${ID}`)).toEqual({
      response: 'yes',
      appointmentId: ID,
    })
    expect(attendanceFromChoice(`menu:appt_reschedule:${ID}`)).toEqual({
      response: 'reschedule',
      appointmentId: ID,
    })
  })

  it('otras opciones de menú, ids rotos o nada → null', () => {
    for (const id of ['menu:schedule_visit', `menu:survey:${ID}:4`, 'menu:appt_confirm:x', null]) {
      expect(attendanceFromChoice(id), String(id)).toBeNull()
    }
  })
})
