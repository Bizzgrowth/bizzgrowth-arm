import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DataToolbar, ToolbarLabel } from '../../../src/components/ui/data-toolbar'

describe('DataToolbar', () => {
  it('reúne búsqueda, filtros, extras, orden, vista y botón principal en una sola barra', () => {
    render(
      <DataToolbar
        search=""
        onSearchChange={vi.fn()}
        searchPlaceholder="Buscar casas…"
        filters={<button type="button">Filtro</button>}
        actions={<button type="button">Limpiar</button>}
        sort={<button type="button">Orden</button>}
        view={<button type="button">Vista</button>}
        primary={
          <button type="button">
            <ToolbarLabel>Nueva casa</ToolbarLabel>
          </button>
        }
        footer={<p>Chips</p>}
      />,
    )
    const bar = screen.getByRole('toolbar', { name: 'Herramientas del listado' })
    expect(within(bar).getByRole('searchbox', { name: 'Buscar casas…' })).toBeTruthy()
    for (const name of ['Filtro', 'Limpiar', 'Orden', 'Vista', 'Nueva casa']) {
      expect(within(bar).getByRole('button', { name })).toBeTruthy()
    }
    // El pie (chips de filtros activos) va fuera de la línea de controles.
    expect(within(bar).queryByText('Chips')).toBeNull()
    expect(screen.getByText('Chips')).toBeTruthy()
    // El botón principal se ubica al final en escritorio (orden CSS por contenedor).
    const primary = bar.querySelector('[data-slot="toolbar-primary"]')
    expect(primary?.className).toContain('@4xl:order-6')
  })

  it('la búsqueda aplica con debounce y se puede limpiar', async () => {
    const onSearch = vi.fn()
    const user = userEvent.setup()
    render(<DataToolbar search="" onSearchChange={onSearch} debounceMs={50} />)
    await user.type(screen.getByRole('searchbox'), 'poblado')
    await waitFor(() => expect(onSearch).toHaveBeenLastCalledWith('poblado'))
    await user.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }))
    expect(onSearch).toHaveBeenLastCalledWith('')
  })

  it('sin búsqueda el botón principal queda junto a la vista, al final', () => {
    render(
      <DataToolbar
        filters={<span>f</span>}
        view={<span>v</span>}
        primary={<button type="button">Nueva cita</button>}
      />,
    )
    const bar = screen.getByRole('toolbar')
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(bar.querySelector('[data-slot="toolbar-primary"]')?.className).toContain('order-6')
    expect(bar.querySelector('[data-slot="toolbar-end"]')?.className).toContain('ml-auto')
  })
})
