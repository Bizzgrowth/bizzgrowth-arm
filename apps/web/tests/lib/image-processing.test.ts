import { describe, expect, it } from 'vitest'
import { drawCrop, fileFromBlob, rotatedBox } from '../../src/lib/image-processing'

describe('procesado de imagen del editor', () => {
  it('rotatedBox: 0° conserva el tamaño y 90° lo intercambia', () => {
    expect(rotatedBox(400, 200, 0)).toEqual({ w: 400, h: 200 })
    const r = rotatedBox(400, 200, 90)
    expect(r.w).toBeCloseTo(200)
    expect(r.h).toBeCloseTo(400)
  })

  it('drawCrop lleva el encuadre (porcentajes) al lienzo de salida', () => {
    const calls: [string, number[]][] = []
    const rec =
      (name: string) =>
      (...args: unknown[]) =>
        calls.push([name, args.filter((a): a is number => typeof a === 'number')])
    const ctx = {
      save: rec('save'),
      restore: rec('restore'),
      clearRect: rec('clearRect'),
      scale: rec('scale'),
      translate: rec('translate'),
      rotate: rec('rotate'),
      drawImage: rec('drawImage'),
      imageSmoothingQuality: 'low',
    } as unknown as CanvasRenderingContext2D
    const img = { naturalWidth: 1000, naturalHeight: 500, width: 1000, height: 500 }
    // Cuadrado centrado de 500×500 (50% del ancho, 100% del alto) sin rotación → 512 px.
    drawCrop(
      ctx,
      img as HTMLImageElement,
      { x: 25, y: 0, width: 50, height: 100, rotation: 0 },
      512,
    )
    const scale = calls.find(([n]) => n === 'scale')?.[1]
    expect(scale?.[0]).toBeCloseTo(512 / 500)
    expect(scale?.[1]).toBeCloseTo(512 / 500)
    const translates = calls.filter(([n]) => n === 'translate').map(([, a]) => a)
    expect(translates[0]).toEqual([-250, -0])
    expect(translates[1]).toEqual([500, 250])
    expect(calls.find(([n]) => n === 'drawImage')?.[1]).toEqual([-500, -250, 1000, 500])
  })

  it('fileFromBlob usa la extensión del tipo real', () => {
    expect(fileFromBlob(new Blob(['x'], { type: 'image/webp' }), 'logo').name).toBe('logo.webp')
    expect(fileFromBlob(new Blob(['x'], { type: 'image/png' }), 'avatar').name).toBe('avatar.png')
  })
})
