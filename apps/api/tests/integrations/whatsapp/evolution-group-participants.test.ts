import { describe, expect, it } from 'vitest'
import { evolutionContactOps } from '../../../src/integrations/whatsapp/evolution-contacts'

/*
 * (punto 10): `GET /group/participants/{inst}?groupJid=` de Evolution 2.3.8 (verificado en
 * producción): participantes solo con `id` (…@lid), `username`, `name` e `imgUrl`, sin teléfono.
 */

describe('Evolution: participantes de un grupo', () => {
  it('pide la ruta con el grupo codificado y normaliza la respuesta', async () => {
    const calls: { method: string; path: string }[] = []
    const ops = evolutionContactOps(async <T>(method: string, path: string) => {
      calls.push({ method, path })
      return {
        participants: [
          {
            id: '187700000000101@lid',
            username: '@horizonteconstructora',
            name: null,
            imgUrl: 'https://pps.whatsapp.net/v/a.jpg',
          },
          {
            id: '187700000000201@lid',
            username: null,
            name: 'Laura',
            imgUrl: null,
            admin: 'admin',
          },
          { username: 'sin-id' },
        ],
      } as T
    }, 'horizonte')
    const out = await ops.groupParticipants('120363000000000501@g.us')
    expect(calls).toEqual([
      { method: 'GET', path: '/group/participants/horizonte?groupJid=120363000000000501%40g.us' },
    ])
    expect(out).toEqual([
      {
        id: '187700000000101@lid',
        username: 'horizonteconstructora',
        name: null,
        imgUrl: 'https://pps.whatsapp.net/v/a.jpg',
      },
      { id: '187700000000201@lid', username: null, name: 'Laura', imgUrl: null },
    ])
  })
})
