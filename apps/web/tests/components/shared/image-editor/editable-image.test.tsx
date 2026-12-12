import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { toast } from '@/lib/toast'
import {
  EditableImage,
  type EditableImageValue,
} from '../../../../src/components/shared/image-editor/editable-image'

const EMPTY: EditableImageValue = { url: null, sourceUrl: null, crop: null }
const WITH_IMAGE: EditableImageValue = {
  url: '/media/t/branding/logo.webp',
  sourceUrl: '/media/t/branding/logo-original.webp',
  crop: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
}

function setup(value: EditableImageValue, canEdit = true) {
  const onUpload = vi.fn(async () => undefined)
  const onRemove = vi.fn(async () => undefined)
  render(
    <EditableImage
      kind="logo"
      value={value}
      alt="Logo de Andina"
      fallback={<span>AP</span>}
      onUpload={onUpload}
      onRemove={onRemove}
      canEdit={canEdit}
      className="size-24"
    />,
  )
  return { onUpload, onRemove }
}

describe('Imagen editable (logo/avatar)', () => {
  it('sin imagen muestra las iniciales y un botón para subir', () => {
    setup(EMPTY)
    expect(screen.getByText('AP')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Subir logo' })).toBeTruthy()
  })

  it('con imagen, el clic abre el menú de edición con ajustar, cambiar y quitar', async () => {
    const user = userEvent.setup()
    setup(WITH_IMAGE)
    // Dentro del botón la imagen es decorativa (el nombre es "Editar logo"): oculta a lectores.
    expect(
      screen.getByRole('img', { name: 'Logo de Andina', hidden: true }).getAttribute('src'),
    ).toBe(WITH_IMAGE.url)
    await user.click(screen.getByRole('button', { name: 'Editar logo' }))
    expect(await screen.findByRole('menuitem', { name: /ajustar encuadre/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /subir otra imagen/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /quitar logo/i })).toBeTruthy()
  })

  it('quitar pide confirmación y luego llama a onRemove', async () => {
    const user = userEvent.setup()
    const { onRemove } = setup(WITH_IMAGE)
    await user.click(screen.getByRole('button', { name: 'Editar logo' }))
    await user.click(await screen.findByRole('menuitem', { name: /quitar logo/i }))
    expect(onRemove).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('button', { name: 'Quitar' }))
    await waitFor(() => expect(onRemove).toHaveBeenCalledTimes(1))
  })

  it('rechaza un formato no permitido sin abrir el editor', async () => {
    const error = vi.spyOn(toast, 'error')
    const user = userEvent.setup({ applyAccept: false })
    const { onUpload } = setup(EMPTY)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['x'], 'doc.pdf', { type: 'application/pdf' }))
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/formato no permitido/i))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onUpload).not.toHaveBeenCalled()
  })

  it('una foto HEIC del iPhone explica que se guarde como JPG o PNG', async () => {
    const error = vi.spyOn(toast, 'error')
    const user = userEvent.setup({ applyAccept: false })
    const { onUpload } = setup(EMPTY)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['x'], 'IMG_2025.HEIC', { type: '' }))
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/HEIC.*JPG o PNG/))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onUpload).not.toHaveBeenCalled()
  })

  it('sin permiso de edición solo muestra la imagen', () => {
    setup(WITH_IMAGE, false)
    expect(screen.getByRole('img', { name: 'Logo de Andina' })).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
