import { render, screen } from '@testing-library/react'
import { UserRound } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FormField } from '@/components/ui/form-field'
import { ReadOnlyValue } from '../../../src/features/appointments/components/appointment-form/read-only-value'
import { DateTimePicker } from '../../../src/features/appointments/components/date-time-picker'
import { axeViolations } from '../../support/axe'

/*
 * "Día y hora" y "Cliente (lead)" (edición) tenían un `<label for>` apuntando a un `div`:
 * el control no tenía nombre accesible. Ahora los nombra `aria-labelledby` (o el propio label en
 * móvil, donde el selector es un botón).
 */

function mockViewport(mobile: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(max-width: 639px)' ? mobile : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })),
  )
}

afterEach(() => vi.unstubAllGlobals())

function Picker() {
  return (
    <FormField label="Día y hora" error="Elige una hora">
      <DateTimePicker value={{ date: '', time: '' }} onChange={() => {}} durationMinutes={60} />
    </FormField>
  )
}

const RULES = ['label', 'aria-allowed-attr', 'aria-valid-attr-value', 'aria-required-attr']

describe('DateTimePicker dentro de FormField', () => {
  it('escritorio: el grupo se llama "Día y hora" y axe no ve problemas de etiqueta', async () => {
    mockViewport(false)
    const { container } = render(<Picker />)
    const group = screen.getByRole('group', { name: 'Día y hora' })
    expect(group.getAttribute('aria-describedby')).toBeTruthy()
    expect(await axeViolations(container, RULES)).toEqual([])
  })

  it('móvil: el botón que abre el selector se llama "Día y hora"', async () => {
    mockViewport(true)
    const { container } = render(<Picker />)
    expect(screen.getByRole('button', { name: /Día y hora/ })).toBeTruthy()
    expect(await axeViolations(container, RULES)).toEqual([])
  })
})

describe('ReadOnlyValue (cliente de la cita en edición)', () => {
  it('es un grupo con el nombre de la etiqueta y muestra el cliente', async () => {
    const { container } = render(
      <FormField label="Cliente (lead)">
        <ReadOnlyValue icon={<UserRound aria-hidden="true" />}>Daniela Cárdenas</ReadOnlyValue>
      </FormField>,
    )
    const group = screen.getByRole('group', { name: 'Cliente (lead)' })
    expect(group.textContent).toContain('Daniela Cárdenas')
    expect(await axeViolations(container, RULES)).toEqual([])
  })
})
