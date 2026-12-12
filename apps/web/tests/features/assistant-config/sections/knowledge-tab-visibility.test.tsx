import type { Document } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DocumentsTab from '@/features/assistant-config/sections/knowledge-tab'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * Empleado IA › Conocimiento: cada documento tiene el interruptor «Lo usa el Empleado
 * IA». Apagarlo es inmediato (PATCH /v1/documents/:id) y el contador solo cuenta los que usa.
 */

const NOW = '2026-11-30T15:00:00.000Z'
const doc = (over: Partial<Document>): Document => ({
  id: 'f6a7b8c9-1d2e-4f3a-8b4c-5d6e7f8a9b01',
  filename: 'Políticas de arriendo.pdf',
  fileUrl: '/media/demo/politicas.pdf',
  fileSize: 120_000,
  mimeType: 'application/pdf',
  status: 'ready',
  chunkCount: 12,
  errorMessage: null,
  visibleToBot: true,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
})
const HIDDEN = doc({
  id: 'f6a7b8c9-2e3f-4a4b-9c5d-6e7f8a9b0c02',
  filename: 'Notas internas.md',
  mimeType: 'text/markdown',
  visibleToBot: false,
})
const page = (items: Document[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 100,
  totalPages: 1,
})

afterEach(() => vi.unstubAllGlobals())

describe('Configuración › Conocimiento: documentos que usa el Empleado IA', () => {
  it('muestra cuáles usa y apagar uno llama a la API y lo refleja en el acto', async () => {
    const first = doc({})
    const api = stubApi({
      'GET /v1/documents': () => ({ body: page([first, HIDDEN]) }),
      'PATCH /v1/documents/:id': (c) => ({
        body: { ...first, ...(c.body as { visibleToBot: boolean }) },
      }),
    })
    renderWithSession(<DocumentsTab canManage />)
    const on = await screen.findByRole('switch', {
      name: 'Lo usa el Empleado IA: Políticas de arriendo.pdf',
    })
    const off = screen.getByRole('switch', { name: 'Lo usa el Empleado IA: Notas internas.md' })
    expect([on.getAttribute('aria-checked'), off.getAttribute('aria-checked')]).toEqual([
      'true',
      'false',
    ])
    // Solo cuenta los que el Empleado IA puede consultar.
    expect(screen.getByText('1 listo para consultar')).toBeTruthy()
    expect(screen.getByText('No lo usa')).toBeTruthy()

    await userEvent.click(on)
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')
    expect(patch?.path).toBe(`/v1/documents/${first.id}`)
    expect(patch?.body).toEqual({ visibleToBot: false })
    await waitFor(() => expect(on.getAttribute('aria-checked')).toBe('false'))
    expect(screen.queryByText('1 listo para consultar')).toBeNull()
  })

  it('sin permiso de administrar el interruptor no se puede tocar', async () => {
    stubApi({ 'GET /v1/documents': () => ({ body: page([doc({})]) }) })
    renderWithSession(<DocumentsTab canManage={false} />, { role: 'read_only' })
    const sw = await screen.findByRole('switch', {
      name: 'Lo usa el Empleado IA: Políticas de arriendo.pdf',
    })
    expect((sw as HTMLButtonElement).disabled).toBe(true)
  })
})
