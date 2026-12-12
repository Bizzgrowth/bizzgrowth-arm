import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { EntityPicker } from '../../../src/components/shared/entity-picker'
import { PhoneField } from '../../../src/components/shared/phone-field'
import { PhoneInput } from '../../../src/components/shared/phone-input'
import { FormField } from '../../../src/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../src/components/ui/select'
import { TimeField } from '../../../src/components/ui/time-field'

/** Simula `<Controller render={…}>`: el control real queda anidado, no es el hijo directo. */
function Wrapper({ children }: { children: ReactNode }) {
  return <>{children}</>
}

describe('FormField', () => {
  it('enlaza la etiqueta y el error con un SelectTrigger anidado (5.5)', () => {
    render(
      <FormField label="Tipo de operación" error="Elige una opción">
        <Wrapper>
          <Select value="sale">
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="sale">Venta</SelectItem>
            </SelectContent>
          </Select>
        </Wrapper>
      </FormField>,
    )
    const trigger = screen.getByLabelText('Tipo de operación')
    expect(trigger.getAttribute('role')).toBe('combobox')
    expect(trigger.getAttribute('aria-invalid')).toBe('true')
    const describedBy = trigger.getAttribute('aria-describedby') ?? ''
    expect(document.getElementById(describedBy)?.textContent).toBe('Elige una opción')
  })

  it('los controles propios anidados en un Controller toman su nombre de la etiqueta', () => {
    const noop = () => {}
    render(
      <>
        <FormField label="Inmueble" error="Indica el inmueble">
          <Wrapper>
            <EntityPicker
              title="Elegir inmueble"
              value={null}
              onChange={noop}
              options={[]}
              search=""
              onSearchChange={noop}
            />
          </Wrapper>
        </FormField>
        <FormField label="WhatsApp de contacto">
          <Wrapper>
            <PhoneField value="" onChange={noop} />
          </Wrapper>
        </FormField>
        <FormField label="Teléfono (opcional)">
          <Wrapper>
            <PhoneInput value="" onChange={noop} />
          </Wrapper>
        </FormField>
        <FormField label="Desde" description="Hora de apertura">
          <Wrapper>
            <TimeField value="08:00" onChange={noop} />
          </Wrapper>
        </FormField>
      </>,
    )
    const picker = screen.getByRole('combobox', { name: 'Inmueble' })
    expect(picker.getAttribute('aria-invalid')).toBe('true')
    expect(
      document.getElementById(picker.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Indica el inmueble')
    expect(screen.getByRole('textbox', { name: 'WhatsApp de contacto' })).toBeTruthy()
    const phone = screen.getByRole('textbox', { name: 'Teléfono (opcional)' })
    // El indicativo conserva su propio nombre e id (sin repetir el del campo).
    const country = screen.getByRole('combobox', { name: 'Indicativo del país' })
    expect(country.id).toBe(`${phone.id}-country`)
    const time = screen.getByRole('button', { name: 'Desde' })
    expect(document.getElementById(time.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Hora de apertura',
    )
    // Ningún id repetido entre los controles de los campos.
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('fuera de un FormField los controles no inventan id ni aria', () => {
    render(<PhoneField value="" onChange={() => {}} aria-label="Teléfono suelto" />)
    const input = screen.getByRole('textbox', { name: 'Teléfono suelto' })
    expect(input.id).toBe('')
    expect(input.getAttribute('aria-invalid')).toBeNull()
  })

  it('las props explícitas del control tienen prioridad', () => {
    render(
      <FormField label="Vence">
        <Wrapper>
          <Select value="x">
            <SelectTrigger id="propio">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="x">X</SelectItem>
            </SelectContent>
          </Select>
        </Wrapper>
      </FormField>,
    )
    expect(screen.getByRole('combobox').id).toBe('propio')
  })
})
