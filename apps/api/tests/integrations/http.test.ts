import { describe, expect, it } from 'vitest'
import { download, type HttpFetch, UpstreamError } from '../../src/integrations/http'

/*
 * SEC-26: `download()` no carga el archivo entero antes de comprobar `maxBytes`. Se corta por
 * `content-length` o, sin él, en cuanto lo recibido pasa el límite (sin leer el resto).
 */

/** Respuesta en trozos de `chunk` bytes; cuenta cuántos se llegaron a leer. */
function streamed(total: number, chunk: number, headers: Record<string, string> = {}) {
  const state = { pulled: 0 }
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (state.pulled * chunk >= total) return ctrl.close()
      state.pulled++
      ctrl.enqueue(new Uint8Array(chunk))
    },
  })
  const fetchFn: HttpFetch = async () =>
    new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg', ...headers } })
  return { fetchFn, state }
}

describe('SEC-26: download con límite de tamaño', () => {
  it('content-length mayor que el límite: 413 sin leer el cuerpo', async () => {
    const { fetchFn, state } = streamed(10_000_000, 1024, { 'content-length': '10000000' })
    const err = await download(fetchFn, 'Prueba', 'https://x.test/a.jpg', { maxBytes: 4096 }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(UpstreamError)
    expect((err as UpstreamError).status).toBe(413)
    expect(state.pulled).toBeLessThanOrEqual(1)
  })

  it('sin content-length: corta en cuanto pasa el límite (antes leía los 10 MB)', async () => {
    const { fetchFn, state } = streamed(10_000_000, 1024)
    const err = await download(fetchFn, 'Prueba', 'https://x.test/a.jpg', { maxBytes: 4096 }).catch(
      (e: unknown) => e,
    )
    expect((err as UpstreamError).status).toBe(413)
    expect(state.pulled).toBeLessThan(10)
  })

  it('dentro del límite devuelve los bytes y el tipo', async () => {
    const { fetchFn } = streamed(3000, 1000)
    const out = await download(fetchFn, 'Prueba', 'https://x.test/a.jpg', { maxBytes: 4096 })
    expect(out.data.byteLength).toBe(3000)
    expect(out.mimeType).toBe('image/jpeg')
  })
})
