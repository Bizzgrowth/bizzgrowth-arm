import {
  detectPropertyMedia,
  type PropertyMedia,
  propertyMediaMaxBytes,
} from '@inmobiliaria/contracts'
import { delay, HttpResponse, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { errorJson, mockId, notFound, nowIso, okJson, TENANT_ID } from './crm-seed'

/*
 * Mocks de la multimedia de propiedades: protocolo tus mínimo (crear, HEAD, PATCH, DELETE),
 * `complete`, estado del procesamiento (listo a los ~3 s), reintento y descarte. Los archivos
 * se guardan en memoria del navegador (object URL): sirven para probar la UI sin API.
 */

const v1 = (path: string) => `${API_BASE}/v1${path}`
const TUS = { 'Tus-Resumable': '1.0.0' }
const PROCESS_MS = 3000

interface MockUpload {
  size: number
  offset: number
  name: string
  mime: string
  kind: 'image' | 'video'
  parts: Blob[]
}

const uploads = new Map<string, MockUpload>()
/** Registros de multimedia por id (y por URL para el detalle de propiedades). */
export const mockMedia = new Map<string, PropertyMedia>()

const parseMetadata = (header: string | null) =>
  Object.fromEntries(
    (header ?? '')
      .split(',')
      .map((pair) => pair.trim().split(' '))
      .filter(([k]) => k)
      .map(([k, v]) => [k, v ? atob(v) : '']),
  ) as Record<string, string>

/** Estado según el tiempo transcurrido (simula el servicio de media). */
function current(m: PropertyMedia): PropertyMedia {
  if (m.status !== 'processing') return m
  const elapsed = Date.now() - Date.parse(m.createdAt)
  const next: PropertyMedia =
    elapsed >= PROCESS_MS
      ? {
          ...m,
          status: 'ready',
          progress: 100,
          processedAt: nowIso(),
          whatsappUrl: m.kind === 'video' ? m.url : null,
          thumbUrl: m.kind === 'image' ? m.url : null,
        }
      : { ...m, progress: Math.round((elapsed / PROCESS_MS) * 95) }
  mockMedia.set(m.id, next)
  return next
}

/** Metadatos de las URLs dadas (detalle de propiedades). */
export function mediaForUrls(urls: string[]): PropertyMedia[] {
  const byUrl = new Map([...mockMedia.values()].map((m) => [m.url, m]))
  return urls.flatMap((u) => {
    const m = byUrl.get(u)
    return m ? [current(m)] : []
  })
}

/** Una foto ya lista y editada con IA (marca «IA» y «Versiones» en el gestor de fotos). */
export function seedAiEditedPhoto(url: string) {
  const id = mockId()
  mockMedia.set(id, {
    id,
    kind: 'image',
    status: 'ready',
    url,
    thumbUrl: url,
    posterUrl: null,
    whatsappUrl: null,
    variants: [],
    hlsUrl: null,
    width: 1200,
    height: 896,
    durationMs: null,
    sizeBytes: 412_000,
    outputBytes: 280_000,
    mimeType: 'image/webp',
    originalName: 'editada-con-ia.webp',
    progress: 100,
    error: null,
    createdAt: nowIso(),
    processedAt: nowIso(),
    aiEdited: true,
  })
}

function register(file: Blob, name: string, mime: string, kind: 'image' | 'video') {
  const media: PropertyMedia = {
    id: mockId(),
    kind,
    status: 'processing',
    url: URL.createObjectURL(new Blob([file], { type: mime })),
    thumbUrl: null,
    posterUrl: null,
    whatsappUrl: null,
    variants: [],
    hlsUrl: null,
    width: null,
    height: null,
    durationMs: null,
    sizeBytes: file.size,
    outputBytes: null,
    mimeType: mime,
    originalName: name,
    progress: 0,
    error: null,
    createdAt: nowIso(),
    processedAt: null,
  }
  mockMedia.set(media.id, media)
  return media
}

export const propertyMediaHandlers = [
  http.post(v1('/properties/media/uploads'), async ({ request }) => {
    const meta = parseMetadata(request.headers.get('Upload-Metadata'))
    const size = Number(request.headers.get('Upload-Length') ?? 0)
    const detected = detectPropertyMedia(meta.filename ?? '', meta.filetype)
    if (!detected) return errorJson(415, 'UNSUPPORTED_MEDIA_TYPE', 'Tipo de archivo no permitido')
    if (size > propertyMediaMaxBytes(detected.kind)) {
      return errorJson(413, 'PAYLOAD_TOO_LARGE', 'El archivo es demasiado grande')
    }
    const id = crypto.randomUUID().replaceAll('-', '')
    uploads.set(id, {
      size,
      offset: 0,
      name: meta.filename ?? 'archivo',
      mime: detected.mime,
      kind: detected.kind,
      parts: [],
    })
    return new HttpResponse(null, { status: 201, headers: { ...TUS, Location: `uploads/${id}` } })
  }),

  http.head(v1('/properties/media/uploads/:id'), ({ params }) => {
    const u = uploads.get(String(params.id))
    if (!u) return new HttpResponse(null, { status: 404, headers: TUS })
    return new HttpResponse(null, {
      status: 200,
      headers: {
        ...TUS,
        'Upload-Offset': String(u.offset),
        'Upload-Length': String(u.size),
        'Cache-Control': 'no-store',
      },
    })
  }),

  http.patch(v1('/properties/media/uploads/:id'), async ({ params, request }) => {
    const u = uploads.get(String(params.id))
    if (!u) return new HttpResponse(null, { status: 404, headers: TUS })
    if (Number(request.headers.get('Upload-Offset')) !== u.offset) {
      return new HttpResponse(null, { status: 409, headers: TUS })
    }
    const part = await request.blob()
    // Simula una red de ~8 MB/s.
    await delay(Math.min(1500, 120 + part.size / 8000))
    u.parts.push(part)
    u.offset += part.size
    return new HttpResponse(null, {
      status: 204,
      headers: { ...TUS, 'Upload-Offset': String(u.offset) },
    })
  }),

  http.delete(v1('/properties/media/uploads/:id'), ({ params }) => {
    uploads.delete(String(params.id))
    return new HttpResponse(null, { status: 204, headers: TUS })
  }),

  http.post(v1('/properties/media/complete'), async ({ request }) => {
    const { uploadId } = (await request.json()) as { uploadId?: string }
    const u = uploads.get(uploadId ?? '')
    if (!u) return notFound('Subida')
    if (u.offset < u.size) return errorJson(409, 'INVALID_STATE', 'La subida aún no termina')
    uploads.delete(uploadId ?? '')
    await delay(200)
    return okJson(register(new Blob(u.parts), u.name, u.mime, u.kind), 201)
  }),

  http.post(v1('/properties/media'), async ({ request }) => {
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return errorJson(400, 'VALIDATION_ERROR', 'Falta el archivo')
    const detected = detectPropertyMedia(file.name, file.type)
    if (!detected) return errorJson(415, 'UNSUPPORTED_MEDIA_TYPE', 'Tipo de archivo no permitido')
    await delay(400)
    const media = register(file, file.name, detected.mime, detected.kind)
    return okJson(
      {
        url: media.url,
        key: `${TENANT_ID}/properties/${media.id}`,
        size: file.size,
        mimeType: detected.mime,
        media,
      },
      201,
    )
  }),

  http.get(v1('/properties/media'), ({ request }) => {
    const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',')
    return okJson(
      ids.flatMap((id) => {
        const m = mockMedia.get(id)
        return m ? [current(m)] : []
      }),
    )
  }),

  http.post(v1('/properties/media/:id/retry'), ({ params }) => {
    const m = mockMedia.get(String(params.id))
    if (!m) return notFound('Archivo')
    const next: PropertyMedia = { ...m, status: 'processing', progress: 0, createdAt: nowIso() }
    mockMedia.set(m.id, next)
    return okJson(next)
  }),

  http.delete(v1('/properties/media/:id'), ({ params }) => {
    const id = String(params.id)
    mockMedia.delete(id)
    return okJson({ id, deleted: true })
  }),
]
