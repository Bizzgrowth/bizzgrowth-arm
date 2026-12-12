import {
  autoMapColumns,
  type DataImport,
  IMPORT_ENTITIES,
  IMPORT_FIELDS,
  IMPORT_MAX_BYTES,
  type ImportEntity,
  type ImportPreview,
  type ImportRowError,
  LEAD_DATA_AUTHORIZATION_MESSAGE,
  normalizePhone,
} from '@inmobiliaria/contracts'
import { delay, HttpResponse, http } from 'msw'
import { apiError, json, mockSessionUser, paginate, requireWriter, v1 } from './shared-b'

/*
 * importación masiva en memoria. Lee CSV de verdad (encabezados y filas); un
 * .xlsx se simula con las filas de ejemplo de la plantilla. La vista previa aplica reglas
 * sencillas (obligatorios, celular, números) y el "trabajo" avanza solo con el tiempo.
 */

interface MockImport {
  imp: DataImport
  rows: string[][]
  rejected: { row: number; reason: string; cells: string[] }[]
  planned: { created: number; updated: number; skipped: number }
}

const store = new Map<string, MockImport>()
const ROWS_PER_SECOND = 400

function parseCsv(text: string): string[][] {
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
  const delimiter =
    (lines[0]?.split(';').length ?? 0) > (lines[0]?.split(',').length ?? 0) ? ';' : ','
  return lines.map((l) => l.split(delimiter).map((c) => c.replace(/^"|"$/g, '').trim()))
}

function demoTable(entity: ImportEntity): string[][] {
  const fields = IMPORT_FIELDS[entity]
  const example = fields.map((f) => f.example)
  return [fields.map((f) => f.label), example, example.map((v, i) => (i === 0 ? '' : v)), example]
}

/** Errores de una fila (reglas simplificadas del modo demo). */
function rowErrors(
  entity: ImportEntity,
  mapping: DataImport['mapping'],
  cells: string[],
  row: number,
) {
  const errors: ImportRowError[] = []
  for (const f of IMPORT_FIELDS[entity]) {
    const col = mapping[f.key]
    const raw = col === null || col === undefined ? '' : (cells[col] ?? '').trim()
    if (!raw) {
      if (f.required) errors.push({ row, field: f.key, message: `${f.label}: Es obligatorio` })
      continue
    }
    if (f.kind === 'phone' && !normalizePhone(raw)) {
      errors.push({ row, field: f.key, message: `${f.label}: número inválido` })
    }
    if ((f.kind === 'money' || f.kind === 'integer') && !/^[$\s\d.,]+$/.test(raw)) {
      errors.push({ row, field: f.key, message: `${f.label}: "${raw}" no es un número válido` })
    }
  }
  return errors
}

function analyze(m: MockImport) {
  const { imp } = m
  const errors: ImportRowError[] = []
  let existing = 0
  let excluded = 0
  m.rows.forEach((cells, i) => {
    const row = i + 2
    const e = rowErrors(imp.entity, imp.mapping, cells, row)
    if (e.length === 0 && imp.entity === 'leads' && i > 0 && i % 13 === 0) {
      e.push({
        row,
        field: 'phone',
        message: 'Contacto excluido: el titular revocó la autorización de sus datos (Ley 1581)',
      })
      excluded++
    }
    if (e.length) errors.push(...e)
    else if (i > 0 && i % 7 === 0) existing++
  })
  const invalidRows = new Set(errors.map((e) => e.row)).size
  return { errors, invalidRows, existing, excluded }
}

/** Avanza el "trabajo" según el tiempo transcurrido. */
function tick(m: MockImport) {
  const { imp } = m
  if (!['queued', 'processing'].includes(imp.status) || !imp.startedAt) return
  const elapsed = (Date.now() - new Date(imp.startedAt).getTime()) / 1000
  if (elapsed < 0) return
  imp.status = 'processing'
  const done = Math.min(imp.totalRows, Math.floor(elapsed * ROWS_PER_SECOND) + 1)
  const ratio = done / Math.max(1, imp.totalRows)
  imp.processedRows = done
  imp.result = {
    created: Math.round(m.planned.created * ratio),
    updated: Math.round(m.planned.updated * ratio),
    skipped: Math.round(m.planned.skipped * ratio),
    rejected: Math.round(m.rejected.length * ratio),
  }
  if (done >= imp.totalRows || imp.cancelRequested) {
    imp.status = imp.cancelRequested ? 'cancelled' : 'completed'
    imp.finishedAt = new Date().toISOString()
    imp.sample = []
  }
}

const find = (id: string) => {
  const m = store.get(id)
  if (m) tick(m)
  return m
}
const notFound = () => apiError(404, 'NOT_FOUND', 'Recurso no encontrado')

function toCsv(rows: string[][]) {
  const esc = (c: string) => (/^[=+\-@]/.test(c) ? `'${c}` : c)
  return `﻿${rows.map((r) => r.map((c) => `"${esc(c).replaceAll('"', '""')}"`).join(';')).join('\r\n')}\r\n`
}

const file = (body: string, name: string) =>
  new HttpResponse(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
    },
  })

export const importsHandlers = [
  http.get(v1('/imports/templates/:entity'), ({ params }) => {
    const entity = IMPORT_ENTITIES.find((e) => e === params.entity)
    if (!entity) return notFound()
    const fields = IMPORT_FIELDS[entity]
    return file(
      toCsv([fields.map((f) => f.label), fields.map((f) => f.example)]),
      `plantilla-${entity}.csv`,
    )
  }),

  http.get(v1('/imports'), ({ request }) => {
    const url = new URL(request.url)
    const entity = url.searchParams.get('entity')
    const items = [...store.values()]
      .map((m) => {
        tick(m)
        return m.imp
      })
      .filter((i) => !entity || i.entity === entity)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return json(paginate(items, url))
  }),

  http.post(v1('/imports'), async ({ request }) => {
    const denied = requireWriter()
    if (denied) return denied
    await delay(500)
    const form = await request.formData()
    const entity = IMPORT_ENTITIES.find((e) => e === form.get('entity'))
    const upload = form.get('file')
    if (!entity) return apiError(400, 'VALIDATION_ERROR', 'Elige qué quieres importar')
    if (!(upload instanceof File)) return apiError(400, 'VALIDATION_ERROR', 'Adjunta un archivo')
    if (upload.size > IMPORT_MAX_BYTES) {
      return apiError(413, 'PAYLOAD_TOO_LARGE', 'El archivo supera el máximo de 10 MB')
    }
    const head = new Uint8Array(await upload.slice(0, 4).arrayBuffer())
    const isZip = head[0] === 0x50 && head[1] === 0x4b
    if (head[0] === 0x25 && head[1] === 0x50) {
      return apiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'El archivo no es un CSV ni un Excel (.xlsx)')
    }
    const table = isZip ? demoTable(entity) : parseCsv(await upload.text())
    const [headers = [], ...rows] = table
    if (rows.length === 0) {
      return apiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'El archivo no tiene filas de datos')
    }
    const user = mockSessionUser()
    const imp: DataImport = {
      id: crypto.randomUUID(),
      entity,
      status: 'uploaded',
      fileName: upload.name,
      format: isZip ? 'xlsx' : 'csv',
      fileSize: upload.size,
      totalRows: rows.length,
      headers,
      sample: rows.slice(0, 5),
      mapping: autoMapColumns(entity, headers),
      duplicateMode: 'skip',
      processedRows: 0,
      result: { created: 0, updated: 0, skipped: 0, rejected: 0 },
      cancelRequested: false,
      error: null,
      createdBy: user ? { id: user.id, fullName: user.name } : null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    }
    store.set(imp.id, { imp, rows, rejected: [], planned: { created: 0, updated: 0, skipped: 0 } })
    return json(imp, 201)
  }),

  http.get(v1('/imports/:id'), ({ params }) => {
    const m = find(String(params.id))
    return m ? json(m.imp) : notFound()
  }),

  http.post(v1('/imports/:id/preview'), async ({ params, request }) => {
    const m = find(String(params.id))
    if (!m) return notFound()
    await delay(600)
    const body = (await request.json()) as { mapping: DataImport['mapping'] }
    m.imp.mapping = body.mapping
    const a = analyze(m)
    const missing = IMPORT_FIELDS[m.imp.entity]
      .filter((f) => f.required && (body.mapping[f.key] ?? null) === null)
      .map((f) => f.label)
    const preview: ImportPreview = {
      totalRows: m.rows.length,
      validRows: m.rows.length - a.invalidRows,
      invalidRows: a.invalidRows,
      duplicatesInFile: 0,
      existing: a.existing,
      excluded: a.excluded,
      missingRequired: missing,
      errors: a.errors.slice(0, 200),
      errorsTruncated: a.errors.length > 200,
    }
    return json(preview)
  }),

  http.post(v1('/imports/:id/confirm'), async ({ params, request }) => {
    const m = find(String(params.id))
    if (!m) return notFound()
    const body = (await request.json()) as {
      mapping: DataImport['mapping']
      duplicateMode?: 'skip' | 'update'
      dataAuthorization?: boolean
    }
    if (m.imp.entity === 'leads' && body.dataAuthorization !== true) {
      return apiError(400, 'VALIDATION_ERROR', LEAD_DATA_AUTHORIZATION_MESSAGE)
    }
    if ([...store.values()].some((o) => ['queued', 'processing'].includes(o.imp.status))) {
      return apiError(
        409,
        'CONFLICT',
        'Ya hay una importación en curso en tu inmobiliaria. Espera a que termine.',
      )
    }
    await delay(400)
    m.imp.mapping = body.mapping
    m.imp.duplicateMode = body.duplicateMode ?? 'skip'
    const a = analyze(m)
    const valid = m.rows.length - a.invalidRows
    const update = m.imp.duplicateMode === 'update'
    m.planned = {
      created: valid - a.existing,
      updated: update ? a.existing : 0,
      skipped: update ? 0 : a.existing,
    }
    const byRow = new Map<number, string>()
    for (const e of a.errors)
      byRow.set(e.row, byRow.has(e.row) ? `${byRow.get(e.row)}; ${e.message}` : e.message)
    m.rejected = [...byRow].map(([row, reason]) => ({ row, reason, cells: m.rows[row - 2] ?? [] }))
    m.imp.status = 'queued'
    m.imp.startedAt = new Date(Date.now() + 1500).toISOString()
    return json(m.imp, 202)
  }),

  http.post(v1('/imports/:id/cancel'), ({ params }) => {
    const m = find(String(params.id))
    if (!m) return notFound()
    if (m.imp.status === 'uploaded' || m.imp.status === 'queued') {
      m.imp.status = 'cancelled'
      m.imp.finishedAt = new Date().toISOString()
    } else if (m.imp.status === 'processing') {
      m.imp.cancelRequested = true
    } else {
      return apiError(409, 'INVALID_STATE', 'La importación ya terminó')
    }
    return json(m.imp)
  }),

  http.get(v1('/imports/:id/rejections'), ({ params }) => {
    const m = find(String(params.id))
    if (!m) return notFound()
    const rows = [
      ['Fila', 'Motivo', ...m.imp.headers],
      ...m.rejected.map((r) => [String(r.row), r.reason, ...r.cells]),
    ]
    return file(toCsv(rows), `rechazadas-${m.imp.entity}.csv`)
  }),
]
