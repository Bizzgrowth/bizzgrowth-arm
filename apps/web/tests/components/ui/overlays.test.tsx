import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../../../src/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../src/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../../../src/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '../../../src/components/ui/sheet'

function TestDialog({ dirty }: { dirty?: boolean | 'auto' }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <p>fuera</p>
      <Dialog open={open} onOpenChange={setOpen} dirty={dirty}>
        <DialogContent>
          <DialogTitle>Editar</DialogTitle>
          <DialogDescription>Formulario</DialogDescription>
          <input aria-label="Nombre" />
        </DialogContent>
      </Dialog>
    </>
  )
}

function TestSheet() {
  const [open, setOpen] = useState(true)
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent aria-describedby={undefined}>
        <SheetTitle>Integración</SheetTitle>
      </SheetContent>
    </Sheet>
  )
}

/** El diálogo del formulario (puede quedar aria-hidden bajo la confirmación apilada). */
const dialog = () => document.querySelector('[data-slot="dialog-content"]')
/** Radix cierra con `pointerdown` fuera del contenido (sobre el fondo/overlay). */
const clickOutside = async () => {
  // Radix registra el listener de "clic fuera" un tick después de abrir.
  await new Promise((r) => setTimeout(r, 20))
  const overlay = document.querySelector('[data-slot="dialog-overlay"]') ?? document.body
  fireEvent.pointerDown(overlay)
  fireEvent.pointerUp(overlay)
  fireEvent.click(overlay)
}

describe('Diálogos y paneles', () => {
  it('cierran con Escape', async () => {
    render(<TestDialog />)
    expect(dialog()).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('cierran con clic en el fondo', async () => {
    render(<TestDialog />)
    await clickOutside()
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('con cambios sin guardar piden confirmación antes de cerrar', async () => {
    render(<TestDialog dirty />)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('alertdialog', { name: /Descartar los cambios/ })).toBeTruthy()
    expect(dialog()).toBeTruthy()
    // "Seguir editando" mantiene el diálogo.
    await userEvent.click(screen.getByRole('button', { name: 'Seguir editando' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(dialog()).toBeTruthy()
    // Cerrar con × → confirmar → "Descartar" cierra de verdad.
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('dirty="auto": sin escribir cierra directo; tras escribir pide confirmación', async () => {
    const { unmount } = render(<TestDialog dirty="auto" />)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog()).toBeNull())
    unmount()
    render(<TestDialog dirty="auto" />)
    await userEvent.type(screen.getByLabelText('Nombre'), 'Ana')
    await clickOutside()
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(dialog()).toBeTruthy()
  })

  it('el panel lateral (Sheet) cierra con Escape', async () => {
    render(<TestSheet />)
    expect(screen.getByRole('dialog', { name: 'Integración' })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('Menús y popovers', () => {
  it('el menú desplegable es NO modal: no bloquea el scroll y cierra con clic fuera', async () => {
    render(
      <>
        <button type="button">otro</button>
        <DropdownMenu>
          <DropdownMenuTrigger>Abrir menú</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Opción</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Abrir menú' }))
    expect(await screen.findByRole('menu')).toBeTruthy()
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false)
    expect(document.body.style.pointerEvents).not.toBe('none')
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'otro' }))
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('el menú cierra con Escape', async () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Abrir menú</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Opción</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Abrir menú' }))
    expect(await screen.findByRole('menu')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('el popover cierra con clic fuera y con Escape', async () => {
    render(
      <>
        <button type="button">otro</button>
        <Popover>
          <PopoverTrigger>Abrir popover</PopoverTrigger>
          <PopoverContent>Contenido</PopoverContent>
        </Popover>
      </>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Abrir popover' }))
    expect(await screen.findByText('Contenido')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    await userEvent.click(screen.getByRole('button', { name: 'otro' }))
    await waitFor(() => expect(screen.queryByText('Contenido')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Abrir popover' }))
    expect(await screen.findByText('Contenido')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Contenido')).toBeNull())
  })
})
