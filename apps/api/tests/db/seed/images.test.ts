import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PROPERTY_TYPES } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { HERO_CIUDAD, propertyImages, SEED_MEDIA_DIR } from '../../../src/db/seed/images'

const assetPath = (url: string) =>
  fileURLToPath(new URL(`../../../src/db/seed/assets/${url.split('/').pop()}`, import.meta.url))

describe('fotos del seed', () => {
  it('cada tipo recibe 4-6 fotos existentes, sin repetir dentro de la propiedad', () => {
    for (const type of PROPERTY_TYPES) {
      for (let n = 0; n < 12; n++) {
        const urls = propertyImages(type, n)
        expect(urls.length).toBeGreaterThanOrEqual(4)
        expect(urls.length).toBeLessThanOrEqual(6)
        expect(new Set(urls).size).toBe(urls.length)
        for (const u of urls) {
          expect(u.startsWith(`/media/${SEED_MEDIA_DIR}/`)).toBe(true)
          expect(existsSync(assetPath(u)), u).toBe(true)
        }
      }
    }
  })

  it('es determinista y las portadas varían entre propiedades consecutivas', () => {
    expect(propertyImages('house', 3)).toEqual(propertyImages('house', 3))
    expect(propertyImages('apartment', 0)[0]).not.toBe(propertyImages('apartment', 1)[0])
  })

  it('las fotos hero existen', () => {
    for (const h of HERO_CIUDAD) expect(existsSync(assetPath(`${h}.webp`))).toBe(true)
  })
})
