import type { PropertyMedia } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { useState } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '@/lib/env'
import { MediaManager } from '../../../src/features/properties/components/media-manager'
import type { UploadCallbacks } from '../../../src/features/properties/upload'
import { createTestQueryClient } from '../../support/utils'

const media = (over: Partial<PropertyMedia>): PropertyMedia => ({
  id: crypto.randomUUID(),
  kind: 'image',
  status: 'processing',
  url: '/media/t/properties/x/image.webp',
  thumbUrl: null,
  posterUrl: null,
  whatsappUrl: null,
  variants: [],
  hlsUrl: null,
  width: null,
  height: null,
  durationMs: null,
  sizeBytes: 10,
  outputBytes: null,
  mimeType: 'image/jpeg',
  originalName: 'a.jpg',
  progress: 0,
  error: null,
  createdAt: new Date().toISOString(),
  processedAt: null,
  ...over,
})

/** Subidas simuladas: cada archivo informa progreso y termina con el registro creado. */
const started: { file: File; cb: UploadCallbacks }[] = []
vi.mock('../../../src/features/properties/upload', () => ({
  startUpload: vi.fn(async (file: File, _info: unknown, cb: UploadCallbacks) => {
    started.push({ file, cb })
    cb.onProgress({ sent: file.size / 2, total: file.size })
    return { pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(async () => {}) }
  }),
  retryProcessing: vi.fn(),
  discardMedia: vi.fn(async () => {}),
}))

/** Estado que devuelve la API simulada por id (como el servidor real). */
const ready = new Map<string, PropertyMedia>()
const server = setupServer(
  http.get(`${API_BASE}/v1/properties/media`, ({ request }) => {
    const ids = new URL(request.url).searchParams.get('ids')?.split(',') ?? []
    return HttpResponse.json({ success: true, data: ids.flatMap((id) => ready.get(id) ?? []) })
  }),
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
beforeEach(() => {
  started.length = 0
  ready.clear()
})

function Harness({ onState }: { onState: (s: { images: string[]; videos: string[] }) => void }) {
  const [images, setImages] = useState<string[]>([])
  const [videos, setVideos] = useState<string[]>([])
  onState({ images, videos })
  return (
    <MediaManager
      images={images}
      videos={videos}
      onImagesChange={setImages}
      onVideosChange={setVideos}
    />
  )
}

const file = (name: string, type: string, size?: number) => {
  const f = new File([new Uint8Array(64)], name, { type })
  if (size) Object.defineProperty(f, 'size', { value: size })
  return f
}

describe('MediaManager', () => {
  it('acepta fotos y videos juntos y explica en español lo que rechaza', async () => {
    const user = userEvent.setup({ applyAccept: false })
    let state = { images: [] as string[], videos: [] as string[] }
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Harness onState={(s) => (state = s)} />
      </QueryClientProvider>,
    )
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.getAttribute('accept')).toContain('.heic')
    await user.upload(input, [
      file('sala.jpg', 'image/jpeg'),
      file('recorrido.mov', 'video/quicktime'),
      file('IMG_2040.HEIC', ''),
      file('virus.exe', 'application/x-msdownload'),
      file('enorme.jpg', 'image/jpeg', 30 * 1024 * 1024),
    ])
    const alert = screen.getByRole('alert')
    expect(within(alert).getByText(/enorme\.jpg: supera 25 MB/)).toBeTruthy()
    // Sin tipo ni extensión conocidos decide la firma de los primeros bytes: un .exe no.
    expect(await within(alert).findByText('virus.exe: formato no admitido')).toBeTruthy()

    // 3 subidas en paralelo (la cola no pasa de 3) con progreso visible.
    await waitFor(() => expect(started).toHaveLength(3))
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThanOrEqual(3)
    expect(screen.getAllByText(/50 %/).length).toBeGreaterThan(0)

    // El video entra a la propiedad apenas se registra (se ve "procesando").
    const video = started.find((s) => s.file.name === 'recorrido.mov')
    const v = media({ kind: 'video', mimeType: 'video/quicktime', url: '/media/t/p/v/video.mp4' })
    video?.cb.onSuccess(v)
    await waitFor(() => expect(state.videos).toEqual([v.url]))
    expect(await screen.findByText('Procesando video…')).toBeTruthy()

    // La foto entra cuando el servidor la terminó de optimizar.
    const photo = started.find((s) => s.file.name === 'sala.jpg')
    const p = media({ url: '/media/t/p/f/image.webp' })
    ready.set(p.id, p)
    photo?.cb.onSuccess(p)
    expect(await screen.findByText('Optimizando foto…')).toBeTruthy()
    expect(state.images).toEqual([])
    ready.set(p.id, { ...p, status: 'ready', progress: 100, thumbUrl: '/media/t/p/f/thumb.webp' })
    await waitFor(() => expect(state.images).toEqual([p.url]), { timeout: 5000 })
    expect(await screen.findByText('Portada')).toBeTruthy()
  }, 15_000)

  it('TIFF/BMP por extensión y una foto sin extensión por su firma (PNG real)', async () => {
    const user = userEvent.setup({ applyAccept: false })
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Harness onState={() => {}} />
      </QueryClientProvider>,
    )
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.getAttribute('accept')).toContain('.tif')
    expect(input.getAttribute('accept')).toContain('.bmp')
    const png = new Uint8Array(64)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await user.upload(input, [
      file('plano.TIF', ''),
      file('escaneo.bmp', 'image/bmp'),
      new File([png], 'IMG_sin_extension', { type: '' }),
    ])
    await waitFor(() =>
      expect(started.map((s) => s.file.name).sort()).toEqual([
        'IMG_sin_extension',
        'escaneo.bmp',
        'plano.TIF',
      ]),
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('un error de red se reintenta solo al volver la conexión', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Harness onState={() => {}} />
      </QueryClientProvider>,
    )
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, [file('patio.mp4', 'video/mp4')])
    await waitFor(() => expect(started).toHaveLength(1))
    const { ApiError } = await import('@/lib/api-client')
    started[0]?.cb.onError(
      new ApiError(0, 'NETWORK_ERROR', 'Sin conexión: la subida se reanudará al volver la red'),
    )
    expect((await screen.findAllByText(/Sin conexión/)).length).toBeGreaterThan(0)
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(started).toHaveLength(2))
  })
})
