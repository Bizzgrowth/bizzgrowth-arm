import type { PropertyDetail } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { useState } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AssistantMediaCard } from '@/features/properties/components/assistant-media/assistant-media-card'
import {
  autoPick,
  keepOwn,
  replyBatches,
  toggleSelection,
} from '@/features/properties/components/assistant-media/selection'
import { MediaManager } from '@/features/properties/components/media-manager'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { properties } from '@/mocks/handlers/crm-seed'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/*
 * Selector de «Fotos para WhatsApp» (las que el asistente puede enviar): marcar/desmarcar
 * en la galería, contador «N de M» con el tope de la inmobiliaria, elegir las primeras N, aviso
 * sin selección, vista previa, guardar solo la selección y solo lectura para quien no edita.
 */

const IMGS = ['/media/t/a.webp', '/media/t/b.webp', '/media/t/c.webp', '/media/t/d.webp']
const row = properties[0]
if (!row) throw new Error('falta la propiedad de ejemplo')
const detail = (assistantMedia: string[] = []): PropertyDetail => ({
  ...row,
  title: 'Apto Mirador del Parque 302',
  images: IMGS,
  videos: [],
  media: [],
  owner: null,
  contactForVisitsUser: null,
  assistantMedia,
})

let limit = { max: 10, perReply: 3 }
const patches: unknown[] = []
const server = setupServer(
  http.get(`${API_BASE}/v1/properties/assistant-media-limit`, () =>
    HttpResponse.json({ success: true, data: limit }),
  ),
  http.patch(`${API_BASE}/v1/properties/:id`, async ({ request }) => {
    const body = (await request.json()) as { assistantMedia: string[] }
    patches.push(body)
    return HttpResponse.json({ success: true, data: detail(body.assistantMedia) })
  }),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  patches.length = 0
  limit = { max: 10, perReply: 3 }
})
afterAll(() => server.close())

async function renderCard(p: PropertyDetail, role: 'admin' | 'agent' | 'read_only' = 'agent') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return renderWithRouter(<AssistantMediaCard property={p} />, { queryClient })
}

describe('reglas de la selección', () => {
  it('marca al final, desmarca, no pasa del tope y solo deja lo de la propiedad', () => {
    expect(toggleSelection(['a'], 'b', 3)).toEqual(['a', 'b'])
    expect(toggleSelection(['a', 'b'], 'a', 3)).toEqual(['b'])
    expect(toggleSelection(['a', 'b'], 'c', 2)).toEqual(['a', 'b'])
    expect(keepOwn(['x', 'b', 'b', 'v'], ['a', 'b'], ['v'])).toEqual(['b', 'v'])
    expect(autoPick(IMGS, 3)).toEqual(IMGS.slice(0, 3))
    expect(replyBatches([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]])
    expect(replyBatches([1, 2], 0)).toEqual([])
  })
})

describe('ficha: «Fotos para WhatsApp»', () => {
  it('sin elegidas: aviso suave; «elegir las primeras N» y guardar solo la selección', async () => {
    const user = userEvent.setup()
    await renderCard(detail())
    expect(
      await screen.findByText(/El Empleado IA solo enviará la portada y el enlace a la ficha/),
    ).toBeTruthy()
    expect(screen.getByText('0 de 10')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Elegir automáticamente las primeras 4' }))
    expect(screen.getByText('4 de 10')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Guardar selección' }))
    await waitFor(() => expect(patches).toEqual([{ assistantMedia: IMGS }]))
  })

  it('marcar y desmarcar en la galería con el número de envío; el tope bloquea las demás', async () => {
    limit = { max: 2, perReply: 3 }
    const user = userEvent.setup()
    await renderCard(detail([IMGS[1] ?? '']))
    expect(await screen.findByText('1 de 2')).toBeTruthy()
    const gallery = screen.getByRole('list', { name: 'Fotos y videos de la propiedad' })
    const second = within(gallery).getByRole('button', { name: /la foto 2 .*lugar 1/ })
    expect(second.getAttribute('aria-pressed')).toBe('true')
    await user.click(within(gallery).getByRole('button', { name: 'Enviar la foto 4 por WhatsApp' }))
    expect(screen.getByText('2 de 2')).toBeTruthy()
    const third = within(gallery).getByRole('button', { name: 'Enviar la foto 3 por WhatsApp' })
    expect((third as HTMLButtonElement).disabled).toBe(true)
    // Orden de envío: la que ya estaba (b) y luego la nueva (d).
    const order = screen.getByRole('list', { name: 'Orden de envío por WhatsApp' })
    expect(within(order).getAllByRole('listitem')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Quitar de WhatsApp el envío 1' }))
    expect(screen.getByText('1 de 2')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(screen.getByText('1 de 2')).toBeTruthy()
    expect(patches).toEqual([])
  })

  it('vista previa: álbum con un solo pie y la oferta de más', async () => {
    const user = userEvent.setup()
    await renderCard(detail(IMGS))
    await user.click(await screen.findByRole('button', { name: 'Vista previa' }))
    const dialog = await screen.findByRole('dialog', { name: 'Así le llega al cliente' })
    expect(
      within(dialog).getByText(/📷 Apto Mirador del Parque 302 · 1–3 de 4\s+¿Te mando más\?/),
    ).toBeTruthy()
    expect(within(dialog).getByText(/le llegan las siguientes en tandas: 1–3 · 4/)).toBeTruthy()
  })

  it('solo lectura: ve la selección pero no la cambia', async () => {
    await renderCard(detail([IMGS[0] ?? '']), 'read_only')
    expect(await screen.findByText('1 de 10')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Fotos y videos de la propiedad' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Elegir automáticamente/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Quitar de WhatsApp/ })).toBeNull()
  })
})

function Harness({ onSelection }: { onSelection: (s: string[]) => void }) {
  const [images, setImages] = useState(IMGS)
  const [selection, setSelection] = useState<string[]>([])
  onSelection(selection)
  return (
    <MediaManager
      images={images}
      videos={[]}
      onImagesChange={(v) => {
        setImages(v)
        setSelection(keepOwn(selection, v, []))
      }}
      onVideosChange={() => {}}
      assistant={{
        title: 'Apto',
        value: selection,
        onChange: setSelection,
        limit: { max: 10, perReply: 3 },
      }}
    />
  )
}

describe('formulario: casilla en cada foto de la galería', () => {
  it('marca en orden y quitar la foto de la propiedad la saca de la selección', async () => {
    const user = userEvent.setup()
    let selection: string[] = []
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Harness onSelection={(s) => (selection = s)} />
      </QueryClientProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'Enviar la foto 3 por WhatsApp' }))
    await user.click(screen.getByRole('button', { name: 'Enviar la foto 1 por WhatsApp' }))
    expect(selection).toEqual([IMGS[2], IMGS[0]])
    expect(screen.getByText('2 de 10')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Quitar foto 3' }))
    expect(selection).toEqual([IMGS[0]])
  })
})
