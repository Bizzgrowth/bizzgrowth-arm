import { describe, expect, it } from 'vitest'
import { type HttpFetch, UpstreamError } from '../../src/integrations/http'
import { buildNotionProperties, createNotionClient } from '../../src/integrations/notion/client'
import { fakeFetch, jsonResponse } from '../../src/integrations/testing'
import { createWasiClient, WASI_STATUS_ON_PAGE } from '../../src/integrations/wasi/client'

/** actualizar/archivar en Notion y actualizar/retirar en Wasi (HTTP simulado). */

describe('cliente de Notion', () => {
  it('al actualizar vacía las columnas sin valor y quita la relación; archivar = papelera', async () => {
    const http = fakeFetch((r) =>
      r.url.startsWith('https://api.notion.com/v1/pages/')
        ? jsonResponse({ object: 'page', id: 'p1' })
        : null,
    )
    const notion = createNotionClient(
      { token: 'secret_x', propertiesDatabaseId: 'db1', ownersDatabaseId: 'db2' },
      http.fetch,
    )
    await notion.updateProperty('p1', { title: 'Casa', zone: null, price: 10 }, null)
    const body = http.calls[0]?.json as { properties: Record<string, unknown> }
    expect(http.calls[0]?.method).toBe('PATCH')
    expect(body.properties.Zona).toEqual({ rich_text: [] })
    expect(body.properties.Precio).toEqual({ number: 10 })
    expect(body.properties.Propietario).toEqual({ relation: [] })
    await notion.archivePage('p1')
    expect(http.calls[1]?.json).toEqual({ in_trash: true })
  })

  it('al crear omite lo vacío (no manda columnas en blanco)', () => {
    const props = buildNotionProperties(
      { title: { name: 'Nombre', type: 'title' }, zone: { name: 'Zona', type: 'rich_text' } },
      { title: 'Casa', zone: null },
    )
    expect(Object.keys(props)).toEqual(['Nombre'])
  })
})

describe('cliente de Wasi', () => {
  it('actualizar va a /property/update/{id} con el pin aproximado y el estado en la página', async () => {
    const http = fakeFetch((r) =>
      r.url.includes('/property/update/') ? jsonResponse({ status: 'success' }) : null,
    )
    const wasi = createWasiClient(
      { apiUrl: 'https://api.wasi.co/v1', idCompany: '9', token: 't0k' },
      http.fetch,
    )
    await wasi.updateProperty('55', { id_status_on_page: WASI_STATUS_ON_PAGE.inactive })
    const call = http.calls[0]
    expect(call?.url).toContain('https://api.wasi.co/v1/property/update/55?id_company=9')
    const form = new URLSearchParams(call?.body)
    expect(form.get('id_status_on_page')).toBe('2')
    expect(form.get('id_publish_on_map')).toBe('2')
  })
})

/*
 * SEC-50: las salidas a Wasi y Notion no siguen redirecciones (el token de Wasi va en la
 * URL y una redirección podría llevar la petición a la red interna) y acotan el tamaño de la
 * respuesta (no se carga en memoria una respuesta gigante).
 */
describe('salidas acotadas a Wasi y Notion (SEC-50)', () => {
  const seen: RequestInit[] = []
  const recording =
    (res: () => Response): HttpFetch =>
    async (_input, init) => {
      seen.push(init ?? {})
      return res()
    }
  const big = (extra: Record<string, unknown>) =>
    JSON.stringify({ ...extra, pad: 'x'.repeat(2 * 1024 * 1024) })

  it('Wasi: sin seguir redirecciones; un 3xx es un error sin reintento', async () => {
    seen.length = 0
    const wasi = createWasiClient(
      { apiUrl: 'https://api.wasi.co/v1', idCompany: '9', token: 't0k' },
      recording(
        () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.5/' } }),
      ),
    )
    const err = await wasi.ping().catch((e: unknown) => e)
    expect(seen[0]?.redirect).toBe('manual')
    expect(err).toBeInstanceOf(UpstreamError)
    expect((err as UpstreamError).retryable).toBe(false)
  })

  it('Wasi: respuesta de más de 1 MB → error 413, sin cargarla entera', async () => {
    const wasi = createWasiClient(
      { apiUrl: 'https://api.wasi.co/v1', idCompany: '9', token: 't0k' },
      recording(() => new Response(big({ status: 'success' }), { status: 200 })),
    )
    const err = await wasi.ping().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UpstreamError)
    expect((err as UpstreamError).status).toBe(413)
  })

  it('Notion: sin seguir redirecciones y con la respuesta acotada', async () => {
    seen.length = 0
    const notion = createNotionClient(
      { token: 'secret_x', propertiesDatabaseId: 'db1', ownersDatabaseId: 'db2' },
      recording(() => new Response(big({ object: 'user', id: 'u1' }), { status: 200 })),
    )
    await expect(notion.ping()).rejects.toThrow()
    expect(seen[0]?.redirect).toBe('manual')
  })
})
