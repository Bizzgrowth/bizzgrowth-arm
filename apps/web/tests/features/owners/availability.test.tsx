import { availabilityReplaceSchema } from '@inmobiliaria/contracts'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  copyToWeekdays,
  draftToSlots,
  emptyWeek,
  findOverlaps,
  slotsToDraft,
  validateRanges,
} from '../../../src/features/owners/availability'
import { AvailabilityEditor } from '../../../src/features/owners/components/availability-editor'

const r = (key: string, start: string, end: string) => ({ key, start, end })

/** Elige una hora en el selector propio (botón + lista de horas en un popover). */
async function pickTime(user: ReturnType<typeof userEvent.setup>, label: RegExp, time: string) {
  await user.click(screen.getByRole('button', { name: label }))
  await user.click(await screen.findByRole('button', { name: time }))
}

describe('findOverlaps / validateRanges', () => {
  it('detecta franjas que se cruzan el mismo día', () => {
    const overlaps = findOverlaps([r('a', '09:00', '12:00'), r('b', '11:00', '13:00')])
    expect([...overlaps].sort()).toEqual(['a', 'b'])
  })

  it('franjas contiguas (bordes que se tocan) no se cruzan', () => {
    expect(findOverlaps([r('a', '09:00', '12:00'), r('b', '12:00', '14:00')]).size).toBe(0)
  })

  it('detecta una franja contenida dentro de otra aunque no sea la anterior inmediata', () => {
    const overlaps = findOverlaps([
      r('a', '08:00', '18:00'),
      r('b', '09:00', '10:00'),
      r('c', '11:00', '12:00'),
    ])
    expect([...overlaps].sort()).toEqual(['a', 'b', 'c'])
  })

  it('exige fin posterior al inicio y horas completas', () => {
    const errors = validateRanges([r('a', '14:00', '10:00'), r('b', '', '11:00')])
    expect(errors.a).toMatch(/posterior/)
    expect(errors.b).toMatch(/Completa/)
  })

  it('coincide con la regla del contrato (availabilityReplaceSchema)', () => {
    const week = emptyWeek()
    week[1] = [r('a', '09:00', '12:00'), r('b', '11:30', '13:00')]
    expect(Object.keys(validateRanges(week[1])).length).toBeGreaterThan(0)
    expect(availabilityReplaceSchema.safeParse({ slots: draftToSlots(week) }).success).toBe(false)
  })
})

describe('conversión y copia', () => {
  it('ida y vuelta entre filas de la API y el borrador', () => {
    const slots = [
      { dayOfWeek: 3, startTime: '14:00', endTime: '18:00' },
      { dayOfWeek: 1, startTime: '08:00', endTime: '10:00' },
    ]
    expect(draftToSlots(slotsToDraft(slots))).toEqual([
      { dayOfWeek: 1, startTime: '08:00', endTime: '10:00' },
      { dayOfWeek: 3, startTime: '14:00', endTime: '18:00' },
    ])
  })

  it('copia las franjas de un día a lunes–viernes sin tocar el fin de semana', () => {
    const week = emptyWeek()
    week[1] = [r('a', '09:00', '12:00')]
    week[6] = [r('s', '10:00', '11:00')]
    const next = copyToWeekdays(week, 1)
    for (const d of [2, 3, 4, 5]) expect(next[d]?.map((x) => x.start)).toEqual(['09:00'])
    expect(next[6]).toEqual(week[6])
    expect(next[0]).toEqual([])
  })
})

describe('<AvailabilityEditor />', () => {
  it('muestra el error de cruce y deshabilita guardar; al corregirlo guarda todo junto', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <AvailabilityEditor
        slots={[{ dayOfWeek: 1, startTime: '09:00', endTime: '12:00' }]}
        requiresVisitApproval
        onSave={onSave}
        onCancel={() => {}}
      />,
    )
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar disponibilidad' })
    expect(save.disabled).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Agregar franja el Lunes' }))
    await pickTime(user, /^Lunes: inicio de la franja 2/, '11:00 a. m.')

    expect(await screen.findAllByText('Se cruza con otra franja del mismo día')).toHaveLength(2)
    expect(save.disabled).toBe(true)

    await pickTime(user, /^Lunes: inicio de la franja 2/, '12:00 p. m.')
    expect(screen.queryByText('Se cruza con otra franja del mismo día')).toBeNull()
    expect(save.disabled).toBe(false)

    await user.click(save)
    expect(onSave).toHaveBeenCalledTimes(1)
    const input = onSave.mock.calls[0]?.[0]
    expect(input.requiresVisitApproval).toBe(true)
    expect(input.slots).toEqual([
      { dayOfWeek: 1, startTime: '09:00', endTime: '12:00' },
      { dayOfWeek: 1, startTime: '12:00', endTime: expect.any(String) },
    ])
    expect(availabilityReplaceSchema.safeParse(input).success).toBe(true)
  })

  it('marca como inválida una franja que termina antes de empezar', async () => {
    const user = userEvent.setup()
    render(
      <AvailabilityEditor
        slots={[{ dayOfWeek: 6, startTime: '10:00', endTime: '12:00' }]}
        requiresVisitApproval={false}
        onSave={() => {}}
        onCancel={() => {}}
      />,
    )
    await pickTime(user, /^Sábado: fin de la franja 1/, '9:00 a. m.')
    expect(screen.getByRole('alert').textContent).toMatch('posterior a la inicial')
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar disponibilidad' }).disabled,
    ).toBe(true)
  })
})
