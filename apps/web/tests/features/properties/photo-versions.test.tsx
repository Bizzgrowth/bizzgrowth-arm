import type { PropertyMedia } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ImageTile } from '@/features/properties/components/media-manager/media-tiles'
import { PhotoVersionsDialog } from '@/features/properties/components/media-manager/photo-versions-dialog'
import { copilotHandlers } from '@/mocks/handlers/copilot'
import { createTestQueryClient } from '../../support/utils'

/*
 * Gestor de fotos de la ficha: marca «IA» en las fotos editadas con IA y «Versiones» (la
 * original, las vistas previas con su instrucción, quién y cuándo, y cuál quedó guardada).
 */

const server = setupServer(...copilotHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

const PROPERTY = '3f1c2a4e-3b7d-4c2a-9e51-0a7d5c3b2e10'
const URL_A = 'https://images.unsplash.com/photo-1?w=1200'

const media = (over: Partial<PropertyMedia>): PropertyMedia => ({
  id: crypto.randomUUID(),
  kind: 'image',
  status: 'ready',
  url: URL_A,
  thumbUrl: null,
  posterUrl: null,
  whatsappUrl: null,
  variants: [],
  hlsUrl: null,
  width: 1200,
  height: 896,
  durationMs: null,
  sizeBytes: 10,
  outputBytes: 10,
  mimeType: 'image/webp',
  originalName: 'a.webp',
  progress: 100,
  error: null,
  createdAt: new Date().toISOString(),
  processedAt: new Date().toISOString(),
  ...over,
})

const tile = (m: PropertyMedia, onVersions?: () => void) =>
  render(
    <div className="relative">
      <ImageTile
        url={m.url}
        media={m}
        index={2}
        handle={() => <span>mover</span>}
        onCover={vi.fn()}
        onRemove={vi.fn()}
        onVersions={onVersions}
      />
    </div>,
  )

describe('fotos editadas con IA en el gestor', () => {
  it('marca «IA» que abre las versiones; sin IA no hay marca pero sí «Versiones»', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    const { unmount } = tile(media({ aiEdited: true }), open)
    await user.click(screen.getByRole('button', { name: 'Foto 3 editada con IA: ver versiones' }))
    await user.click(screen.getByRole('button', { name: 'Versiones de la foto 3' }))
    expect(open).toHaveBeenCalledTimes(2)
    unmount()
    tile(media({}), open)
    expect(screen.queryByText('IA')).toBeNull()
    expect(screen.getByRole('button', { name: 'Versiones de la foto 3' })).toBeTruthy()
  })

  it('sin propiedad creada (sin «Versiones») la marca es solo informativa', () => {
    tile(media({ aiEdited: true }))
    expect(screen.getByTitle('Editada con IA')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Versiones/ })).toBeNull()
  })

  it('«Versiones» lista de la más reciente a la original con estado, instrucción y autor', async () => {
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <PhotoVersionsDialog propertyId={PROPERTY} url={URL_A} index={1} onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    )
    const dialog = await screen.findByRole('dialog', { name: 'Versiones de la foto 2' })
    const items = await within(dialog).findAllByRole('listitem')
    expect(items).toHaveLength(4)
    expect(within(items[0] as HTMLElement).getByText('Versión 3 (sobre la 2)')).toBeTruthy()
    expect(within(items[0] as HTMLElement).getByText('Guardada')).toBeTruthy()
    expect(within(items[0] as HTMLElement).getByText(/Carolina Pérez/)).toBeTruthy()
    expect(within(items[2] as HTMLElement).getByText('Vencida')).toBeTruthy()
    expect(within(items[2] as HTMLElement).getByText('Archivo vencido')).toBeTruthy()
    expect(within(items[3] as HTMLElement).getByText('Foto original')).toBeTruthy()
    expect(within(dialog).getByText('«Enderézala y quita las cajas del piso»')).toBeTruthy()
  })
})
