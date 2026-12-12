import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  type Document,
  type DocumentStatus,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, hoursAgo, json, paginate, requireWriter, uuid, v1 } from './shared-b'

interface MockDocument extends Document {
  /** Instantes (ms) en que pasa a `processing` y a `ready` (simula el job de embeddings). */
  processingAt?: number
  readyAt?: number
}

const start = Date.now()

const docs: MockDocument[] = [
  {
    id: 'f6a7b8c9-1d2e-4f3a-8b4c-5d6e7f8a9b01',
    filename: 'Políticas de arriendo 2026.pdf',
    fileUrl: '/media/demo/politicas-arriendo-2026.pdf',
    fileSize: 1_284_512,
    mimeType: 'application/pdf',
    status: 'ready',
    chunkCount: 42,
    errorMessage: null,
    visibleToBot: true,
    createdAt: daysAgo(12),
    updatedAt: daysAgo(12),
  },
  {
    id: 'f6a7b8c9-2e3f-4a4b-9c5d-6e7f8a9b0c02',
    filename: 'Preguntas frecuentes compradores.md',
    fileUrl: '/media/demo/faq-compradores.md',
    fileSize: 18_940,
    mimeType: 'text/markdown',
    status: 'processing',
    chunkCount: null,
    errorMessage: null,
    visibleToBot: true,
    createdAt: hoursAgo(0.05),
    updatedAt: hoursAgo(0.05),
    readyAt: start + 8000,
  },
  {
    id: 'f6a7b8c9-3f4a-4b5c-ad6e-7f8a9b0c1d03',
    filename: 'Reglamento copropiedad Torre Laureles.pdf',
    fileUrl: '/media/demo/reglamento-torre-laureles.pdf',
    fileSize: 4_812_330,
    mimeType: 'application/pdf',
    status: 'error',
    chunkCount: null,
    errorMessage: 'No se pudo extraer texto: el PDF parece una imagen escaneada.',
    visibleToBot: false,
    createdAt: daysAgo(3),
    updatedAt: daysAgo(3),
  },
]

/** Avanza los estados según el reloj (pending → processing → ready). */
function tick(d: MockDocument) {
  const now = Date.now()
  let status: DocumentStatus = d.status
  if (d.processingAt && now >= d.processingAt && status === 'pending') status = 'processing'
  if (d.readyAt && now >= d.readyAt && (status === 'pending' || status === 'processing')) {
    status = 'ready'
    d.chunkCount = Math.max(3, Math.round((d.fileSize ?? 20_000) / 9_000))
    d.readyAt = undefined
    d.processingAt = undefined
  }
  if (status !== d.status) {
    d.status = status
    d.updatedAt = new Date().toISOString()
  }
}

const publicDoc = ({ processingAt: _p, readyAt: _r, ...d }: MockDocument): Document => d

export const documentsHandlers: HttpHandler[] = [
  http.get(v1('/documents'), async ({ request }) => {
    await delay(240)
    for (const d of docs) tick(d)
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const items = docs.filter((d) => !status || d.status === status).map(publicDoc)
    return json(paginate(items, url, 100))
  }),

  http.get(v1('/documents/:id'), async ({ params }) => {
    const d = docs.find((x) => x.id === String(params.id))
    if (!d) return apiError(404, 'NOT_FOUND', 'Documento no encontrado')
    tick(d)
    return json(publicDoc(d))
  }),

  http.post(v1('/documents'), async ({ request }) => {
    await delay(900)
    const denied = requireWriter()
    if (denied) return denied
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return apiError(400, 'VALIDATION_ERROR', 'Falta el archivo')
    const type = file.type || (file.name.endsWith('.md') ? 'text/markdown' : '')
    if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(type)) {
      return apiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Solo se permiten PDF, TXT o Markdown')
    }
    if (file.size > DOCUMENT_MAX_BYTES) {
      return apiError(413, 'PAYLOAD_TOO_LARGE', 'El archivo supera el máximo de 10 MB')
    }
    const now = Date.now()
    const doc: MockDocument = {
      id: uuid(),
      filename: file.name,
      fileUrl: `/media/demo/${encodeURIComponent(file.name)}`,
      fileSize: file.size,
      mimeType: type,
      status: 'pending',
      chunkCount: null,
      errorMessage: null,
      visibleToBot: true,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      processingAt: now + 2500,
      readyAt: now + 9000,
    }
    docs.unshift(doc)
    return json(publicDoc(doc), 201)
  }),

  http.post(v1('/documents/:id/reprocess'), async ({ params }) => {
    await delay(400)
    const denied = requireWriter()
    if (denied) return denied
    const d = docs.find((x) => x.id === String(params.id))
    if (!d) return apiError(404, 'NOT_FOUND', 'Documento no encontrado')
    const now = Date.now()
    d.status = 'pending'
    d.errorMessage = null
    d.chunkCount = null
    d.processingAt = now + 2000
    d.readyAt = now + 7000
    d.updatedAt = new Date(now).toISOString()
    return json(publicDoc(d))
  }),

  http.patch(v1('/documents/:id'), async ({ params, request }) => {
    await delay(250)
    const denied = requireWriter()
    if (denied) return denied
    const d = docs.find((x) => x.id === String(params.id))
    if (!d) return apiError(404, 'NOT_FOUND', 'Documento no encontrado')
    const body = (await request.json()) as { visibleToBot?: unknown }
    if (typeof body.visibleToBot !== 'boolean') {
      return apiError(400, 'VALIDATION_ERROR', 'Indica si el Empleado IA puede usarlo')
    }
    d.visibleToBot = body.visibleToBot
    d.updatedAt = new Date().toISOString()
    return json(publicDoc(d))
  }),

  http.delete(v1('/documents/:id'), async ({ params }) => {
    await delay(350)
    const denied = requireWriter()
    if (denied) return denied
    const i = docs.findIndex((x) => x.id === String(params.id))
    if (i < 0) return apiError(404, 'NOT_FOUND', 'Documento no encontrado')
    docs.splice(i, 1)
    return json({ id: String(params.id), deleted: true as const })
  }),
]
