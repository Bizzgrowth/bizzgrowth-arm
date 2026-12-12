import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createEvolutionProvider,
  declaredSize,
  MEDIA_DOWNLOAD_MAX_BYTES,
  ProviderError,
  parseEvolutionWebhook,
} from '../../../src/integrations/whatsapp/index'

/*
 * B7 (auditoría de seguridad): un documento que el remitente declara `image/*` se descargaba
 * ENTERO en memoria (base64) antes de mirar su tamaño. Ahora el tamaño declarado se valida antes
 * de pedirle el archivo a Evolution y la descarga se corta al pasar el máximo, con error claro.
 */

function provider(...routes: Parameters<typeof fakeFetch>) {
  const f = fakeFetch(...routes)
  const p = createEvolutionProvider(
    { apiUrl: 'http://evo.test', apiKey: 'k', instanceName: 'inmo-a' },
    f.fetch,
  )
  return { p, calls: f.calls }
}

describe('B7: tope de la multimedia entrante de Evolution', () => {
  it('el tamaño declarado se lee del mensaje (número, texto o Long)', () => {
    expect(declaredSize(1234)).toBe(1234)
    expect(declaredSize('5678')).toBe(5678)
    expect(declaredSize({ low: 10, high: 1 })).toBe(2 ** 32 + 10)
    expect(declaredSize('abc')).toBeUndefined()
    const parsed = parseEvolutionWebhook({
      event: 'messages.upsert',
      data: {
        key: { remoteJid: '573001112233@s.whatsapp.net', id: 'D1', fromMe: false },
        message: {
          documentMessage: { mimetype: 'image/png', fileLength: '999999999', fileName: 'x.png' },
        },
      },
    })
    expect(parsed.messages?.[0]?.mediaRef).toMatchObject({ size: 999_999_999 })
  })

  it('si lo declarado pasa el máximo NO se le pide el archivo a Evolution', async () => {
    const { p, calls } = provider(() => jsonResponse({ base64: 'AAAA' }))
    await expect(
      p.downloadMedia({ id: 'D1', mimeType: 'image/png', size: MEDIA_DOWNLOAD_MAX_BYTES + 1 }),
    ).rejects.toThrow(/supera el máximo/)
    expect(calls).toHaveLength(0)
  })

  it('si miente en el tamaño, la descarga se corta al pasar el máximo', async () => {
    const huge = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(8 * 1024 * 1024).fill(65))
        },
      }),
    )
    const { p } = provider(() => huge)
    const err = await p.downloadMedia({ id: 'D2', size: 10 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).message).toMatch(/supera el máximo/)
  })

  it('una multimedia normal se descarga igual que antes', async () => {
    const { p } = provider(() =>
      jsonResponse({ base64: Buffer.from([1, 2, 3]).toString('base64'), mimetype: 'image/png' }),
    )
    const file = await p.downloadMedia({ id: 'D3', size: 3 })
    expect([...file.data]).toEqual([1, 2, 3])
    expect(file.mimeType).toBe('image/png')
  })
})
