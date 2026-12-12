import { describe, expect, it } from 'vitest'
import {
  assistantMediaKey,
  assistantSendable,
  type BotMediaItem,
} from '../../../src/modules/messaging/assistant-media'
import { albumCaption, pickMediaBatch } from '../../../src/modules/messaging/pipeline'

/*
 * la parte pura del envío de fotos elegidas: qué es enviable, qué tramo sale (sin repetir y
 * con el tope por respuesta) y el pie del álbum.
 */

const P = '0b8a8a4e-0000-4000-8000-0000000000f1'
const img = (n: number): BotMediaItem => ({ url: `/media/t/properties/x/${n}.webp`, type: 'image' })
const list = Array.from({ length: 10 }, (_, i) => img(i + 1))
const caps = { perProperty: 5, perTurn: 5 }

describe('assistantSendable', () => {
  const images = ['/a.webp', '/b.webp', '/c.webp']
  const videos = ['/v.mp4']
  const usable = new Set([...images, ...videos])

  it('devuelve SOLO la selección, en su orden, y marca los videos', () => {
    const r = assistantSendable(
      { images, videos, assistantMedia: ['/c.webp', '/v.mp4', '/a.webp'] },
      usable,
    )
    expect(r.selected).toBe(true)
    expect(r.items).toEqual([
      { url: '/c.webp', type: 'image' },
      { url: '/v.mp4', type: 'video' },
      { url: '/a.webp', type: 'image' },
    ])
  })

  it('ignora lo que no es de la propiedad, lo repetido y lo no utilizable', () => {
    const r = assistantSendable(
      { images, videos, assistantMedia: ['/ajena.jpg', '/b.webp', '/b.webp', '/c.webp'] },
      new Set(['/a.webp', '/b.webp']),
    )
    expect(r.items.map((i) => i.url)).toEqual(['/b.webp'])
  })

  it('sin selección: solo la portada (la primera foto utilizable)', () => {
    const r = assistantSendable({ images, videos, assistantMedia: [] }, new Set(['/b.webp']))
    expect(r).toEqual({ items: [{ url: '/b.webp', type: 'image' }], selected: false })
  })

  it('sin selección ni fotos utilizables: nada', () => {
    expect(assistantSendable({ images, videos, assistantMedia: [] }, new Set()).items).toEqual([])
  })
})

describe('pickMediaBatch', () => {
  it('manda las primeras dentro del tope y cuenta las que quedan', () => {
    const r = pickMediaBatch(list, P, {}, caps)
    expect(r.items.map((i) => i.url)).toEqual(list.slice(0, 5).map((i) => i.url))
    expect(r).toMatchObject({ from: 1, remaining: 5 })
  })

  it('«¿más?»: las siguientes, sin repetir las ya enviadas', () => {
    const first = pickMediaBatch(list, P, {}, caps)
    const sent = Object.fromEntries(first.items.map((i) => [i.key, '2026-11-28T10:00:00Z']))
    const next = pickMediaBatch(list, P, sent, caps)
    expect(next.items.map((i) => i.url)).toEqual(list.slice(5).map((i) => i.url))
    expect(next).toMatchObject({ from: 6, remaining: 0 })
    const done = pickMediaBatch(
      list,
      P,
      { ...sent, ...Object.fromEntries(next.items.map((i) => [i.key, 'x'])) },
      caps,
    )
    expect(done.items).toEqual([])
  })

  it('el tope por respuesta es el menor entre fotos por propiedad y archivos por respuesta', () => {
    expect(pickMediaBatch(list, P, {}, { perProperty: 3, perTurn: 5 }).items).toHaveLength(3)
    expect(pickMediaBatch(list, P, {}, { perProperty: 10, perTurn: 4 }).items).toHaveLength(4)
    expect(pickMediaBatch(list, P, {}, { perProperty: 0, perTurn: 5 }).items).toHaveLength(0)
  })

  it('las claves son por archivo, distintas para foto y video y estables', () => {
    const k1 = assistantMediaKey(P, img(1))
    expect(k1).toMatch(new RegExp(`^${P}:i:[0-9a-f]{12}$`))
    expect(assistantMediaKey(P, img(1))).toBe(k1)
    expect(assistantMediaKey(P, { url: img(1).url, type: 'video' })).toMatch(/:v:/)
  })
})

describe('albumCaption', () => {
  const base = { propertyId: P, title: 'Apto 302', items: [], selected: true }
  const items = (n: number) => list.slice(0, n).map((m) => ({ ...m, key: m.url }))

  it('con más pendientes: rango y oferta de más', () => {
    const c = albumCaption({ ...base, items: items(5), total: 10, from: 1, remaining: 5 }, 'u')
    expect(c).toBe('📷 Apto 302 · 1–5 de 10\n¿Te mando más? Escríbeme «más fotos» 😊')
  })

  it('el último tramo: rango sin oferta', () => {
    const c = albumCaption({ ...base, items: items(5), total: 10, from: 6, remaining: 0 }, 'u')
    expect(c).toBe('📷 Apto 302 · 6–10 de 10')
  })

  it('todas en un tramo: solo el título', () => {
    expect(albumCaption({ ...base, items: items(3), total: 3, from: 1, remaining: 0 }, 'u')).toBe(
      '📷 Apto 302',
    )
  })

  it('sin selección (solo portada): enlace a la ficha', () => {
    const c = albumCaption(
      { ...base, selected: false, items: items(1), total: 1, from: 1, remaining: 0 },
      'https://app.test/p/horizonte/propiedades/1',
    )
    expect(c).toBe('📷 Apto 302\nMás fotos en la ficha: https://app.test/p/horizonte/propiedades/1')
  })
})
