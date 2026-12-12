import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityPicker, type PickerOption } from '@/components/shared/entity-picker'

/*
 * A-2 (v1): en el formulario de cita, el buscador de lead/propiedad era un Popover que, al abrir
 * el teclado del móvil, desplazaba toda la pantalla. Ahora es un Drawer inferior en < 640 px
 * (`EntityPicker`, el mismo que usa `appointment-form.tsx`) y un Popover en escritorio.
 */

const OPTIONS: PickerOption[] = [
  { value: 'l1', label: 'Carlos Rojas', description: '+57 310 987 6543' },
  { value: 'l2', label: 'Diana Mora', description: '+57 300 111 2233' },
]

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

function LeadPicker({ onPick }: { onPick: (v: string | null) => void }) {
  const [value, setValue] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  return (
    <EntityPicker
      title="Elegir lead"
      placeholder="Selecciona el lead"
      searchPlaceholder="Buscar por nombre o teléfono"
      value={value}
      onChange={(v) => {
        setValue(v)
        onPick(v)
      }}
      options={OPTIONS.filter((o) => o.label.toLowerCase().includes(search.toLowerCase()))}
      search={search}
      onSearchChange={setSearch}
    />
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('A-2: selector de lead/propiedad de la cita', () => {
  it('en móvil abre un Drawer con el buscador (no un Popover) y elige con el teclado', async () => {
    mockViewport(true)
    const onPick = vi.fn()
    render(<LeadPicker onPick={onPick} />)
    await userEvent.click(screen.getByText('Selecciona el lead'))
    const drawer = await screen.findByRole('dialog')
    expect(drawer.getAttribute('data-vaul-drawer')).not.toBeNull()
    expect(screen.getByText('Elegir lead')).toBeTruthy()
    const input = screen.getByRole('combobox', { name: 'Buscar por nombre o teléfono' })
    await userEvent.type(input, 'dia')
    await userEvent.keyboard('{Enter}')
    expect(onPick).toHaveBeenCalledWith('l2')
    // El campo muestra la selección (el Drawer se cierra con su animación).
    await waitFor(() => expect(screen.getAllByText('Diana Mora').length).toBeGreaterThan(0))
  })

  it('en escritorio sigue siendo un Popover anclado al campo', async () => {
    mockViewport(false)
    render(<LeadPicker onPick={() => {}} />)
    await userEvent.click(screen.getByText('Selecciona el lead'))
    expect(await screen.findByRole('listbox')).toBeTruthy()
    expect(document.querySelector('[data-vaul-drawer]')).toBeNull()
    expect(document.querySelector('[data-radix-popper-content-wrapper]')).not.toBeNull()
  })
})
