import { describe, expect, it } from 'vitest'
import {
  detectPropertyMedia,
  PROPERTY_IMAGE_MAX_BYTES,
  PROPERTY_MEDIA_ACCEPT,
  PROPERTY_VIDEO_MAX_BYTES,
  propertyMediaMaxBytes,
} from '../src/media-types'
import { propertyCreateSchema } from '../src/properties'
import { mediaCompleteSchema, mediaStatusQuerySchema } from '../src/property-media'

describe('detectPropertyMedia', () => {
  it('por tipo declarado (con alias)', () => {
    expect(detectPropertyMedia('a.jpg', 'image/jpeg')).toEqual({
      kind: 'image',
      mime: 'image/jpeg',
    })
    expect(detectPropertyMedia('a.jpg', 'image/jpg')).toEqual({ kind: 'image', mime: 'image/jpeg' })
    expect(detectPropertyMedia('v.m4v', 'video/x-m4v')).toEqual({
      kind: 'video',
      mime: 'video/mp4',
    })
    expect(detectPropertyMedia('v.mov', 'video/quicktime; codecs=hvc1')?.mime).toBe(
      'video/quicktime',
    )
  })
  it('por extensión cuando el navegador no da tipo (HEIC, MKV, AVI)', () => {
    expect(detectPropertyMedia('IMG_0001.HEIC', '')).toEqual({ kind: 'image', mime: 'image/heic' })
    expect(detectPropertyMedia('casa.mkv', 'application/octet-stream')).toEqual({
      kind: 'video',
      mime: 'video/x-matroska',
    })
    expect(detectPropertyMedia('casa.avi', undefined)?.mime).toBe('video/x-msvideo')
  })
  it('rechaza lo que no es foto/video o se contradice', () => {
    expect(detectPropertyMedia('virus.exe', 'application/x-msdownload')).toBeNull()
    expect(detectPropertyMedia('doc.pdf', 'application/pdf')).toBeNull()
    expect(detectPropertyMedia('foto.jpg', 'video/x-unknown')).toBeNull()
    expect(detectPropertyMedia('sin-extension', '')).toBeNull()
  })
  it('límites y atributo accept', () => {
    expect(propertyMediaMaxBytes('image')).toBe(PROPERTY_IMAGE_MAX_BYTES)
    expect(propertyMediaMaxBytes('video')).toBe(PROPERTY_VIDEO_MAX_BYTES)
    expect(PROPERTY_VIDEO_MAX_BYTES).toBe(2 * 1024 * 1024 * 1024)
    expect(PROPERTY_MEDIA_ACCEPT).toContain('.heic')
    expect(PROPERTY_MEDIA_ACCEPT).toContain('video/quicktime')
  })
})

describe('esquemas de multimedia', () => {
  it('ids de estado: lista de uuid sin repetidos (máx. 100)', () => {
    const id = '0b6c6a52-3b1f-4f9d-9a55-1b2c3d4e5f60'
    expect(mediaStatusQuerySchema.parse({ ids: `${id},${id}` }).ids).toEqual([id])
    expect(mediaStatusQuerySchema.safeParse({ ids: 'x' }).success).toBe(false)
    expect(mediaCompleteSchema.safeParse({ uploadId: 'a'.repeat(32) }).success).toBe(true)
    expect(mediaCompleteSchema.safeParse({ uploadId: '../x' }).success).toBe(false)
  })
  it('hasta 50 fotos y 20 videos por propiedad', () => {
    const base = {
      title: 'Casa grande',
      propertyType: 'house',
      operationType: 'sale',
      price: 1,
      city: 'Medellín',
      state: 'Antioquia',
    }
    const urls = (n: number) => Array.from({ length: n }, (_, i) => `/media/x/${i}.mp4`)
    expect(propertyCreateSchema.safeParse({ ...base, videos: urls(20) }).success).toBe(true)
    const tooMany = propertyCreateSchema.safeParse({ ...base, videos: urls(21) })
    expect(tooMany.success).toBe(false)
    expect(tooMany.error?.issues[0]?.message).toBe('Máximo 20 videos')
  })
})
