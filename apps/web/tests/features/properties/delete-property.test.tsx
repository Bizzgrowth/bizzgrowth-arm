import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { API_BASE } from '@/lib/env'
import { useDeleteProperty } from '../../../src/features/properties/mutations'
import { propertyKeys } from '../../../src/features/properties/queries'
import { createTestQueryClient } from '../../support/utils'

/*
 * Eliminar una propiedad no debe hacer que la ficha ABIERTA la vuelva a pedir (404 en consola,
 * E2E `crud.spec` intermitente): la mutación solo olvida la ficha si nadie la está mostrando; la
 * ficha la olvida después de salir (property-detail-page › onDeleted).
 */

let detailHits = 0
const server = setupServer(
  http.delete(`${API_BASE}/v1/properties/:id`, ({ params }) =>
    HttpResponse.json({ success: true, data: { id: params.id, deleted: true } }),
  ),
  http.get(`${API_BASE}/v1/properties/:id`, () => {
    detailHits++
    return HttpResponse.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'No encontrado' } },
      { status: 404 },
    )
  }),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  detailHits = 0
})
afterAll(() => server.close())

function setup() {
  const qc = createTestQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return { qc, wrapper }
}

describe('eliminar propiedad', () => {
  it('con la ficha abierta: no se quita su caché (no la vuelve a pedir y no hay 404)', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(propertyKeys.detail('p1'), { id: 'p1', title: 'Casa' })
    const { result } = renderHook(
      () => ({
        detail: useQuery({
          queryKey: propertyKeys.detail('p1'),
          queryFn: () => fetch(`${API_BASE}/v1/properties/p1`).then((r) => r.json()),
          staleTime: Number.POSITIVE_INFINITY,
        }),
        remove: useDeleteProperty(),
      }),
      { wrapper },
    )
    await act(() => result.current.remove.mutateAsync('p1'))
    await new Promise((r) => setTimeout(r, 50))
    expect(detailHits).toBe(0)
    expect(qc.getQueryData(propertyKeys.detail('p1'))).toBeTruthy()
  })

  it('sin la ficha abierta (desde el listado): se olvida enseguida', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(propertyKeys.detail('p2'), { id: 'p2', title: 'Apto' })
    const { result } = renderHook(() => useDeleteProperty(), { wrapper })
    await act(() => result.current.mutateAsync('p2'))
    await waitFor(() => expect(qc.getQueryData(propertyKeys.detail('p2'))).toBeUndefined())
    expect(detailHits).toBe(0)
  })
})
