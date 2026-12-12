import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCATE_MESSAGES,
  LocateError,
  locateDevice,
  zoomForAccuracy,
} from '../../../src/features/maps/geolocation'

type Ok = PositionCallback
type Err = PositionErrorCallback

const pos = (accuracy: number, lat = 6.2087, lng = -75.5671) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy } }) as GeolocationPosition
const err = (code: number) => ({ code, message: '' }) as GeolocationPositionError

/** Doble de `navigator.geolocation`: `watch` y `current` deciden qué responde cada llamada. */
function fakeGeo(opts: {
  watch?: (ok: Ok, fail: Err) => void
  current?: (ok: Ok, fail: Err, o?: PositionOptions) => void
}) {
  const cleared: number[] = []
  const currentOpts: (PositionOptions | undefined)[] = []
  const geo = {
    watchPosition: vi.fn((ok: Ok, fail: Err) => {
      opts.watch?.(ok, fail)
      return 7
    }),
    clearWatch: vi.fn((id: number) => cleared.push(id)),
    getCurrentPosition: vi.fn((ok: Ok, fail: Err, o?: PositionOptions) => {
      currentOpts.push(o)
      opts.current?.(ok, fail, o)
    }),
  } as unknown as Geolocation
  return { geo, cleared, currentOpts }
}

const granted = { query: async () => ({ state: 'granted' }) as PermissionStatus }

afterEach(() => vi.useRealTimers())

describe('Usar mi ubicación', () => {
  it('se queda con la lectura que mejora y termina al llegar a la precisión buena', async () => {
    const f = fakeGeo({
      watch: (ok) => {
        ok(pos(900))
        ok(pos(25, 6.21, -75.57))
      },
    })
    const p = await locateDevice({ geolocation: f.geo, permissions: granted, secure: true })
    expect(p).toEqual({ lat: 6.21, lng: -75.57, accuracy: 25 })
    expect(f.cleared).toEqual([7])
    expect(f.geo.getCurrentPosition).not.toHaveBeenCalled()
  })

  it('al agotar el plazo usa la mejor lectura que hubo', async () => {
    vi.useFakeTimers()
    const f = fakeGeo({ watch: (ok) => ok(pos(400)) })
    const run = locateDevice({
      geolocation: f.geo,
      permissions: granted,
      secure: true,
      highTimeoutMs: 5000,
    })
    await vi.advanceTimersByTimeAsync(5000)
    expect((await run).accuracy).toBe(400)
  })

  it('sin GPS (no responde) cae a la ubicación por red con caché reciente', async () => {
    const f = fakeGeo({
      watch: (_ok, fail) => fail(err(3)),
      current: (ok) => ok(pos(1200)),
    })
    const p = await locateDevice({ geolocation: f.geo, permissions: granted, secure: true })
    expect(p.accuracy).toBe(1200)
    expect(f.currentOpts[0]).toMatchObject({ enableHighAccuracy: false })
  })

  it('permiso denegado: aviso inmediato en español, sin pedir posición', async () => {
    const f = fakeGeo({})
    const denied = { query: async () => ({ state: 'denied' }) as PermissionStatus }
    await expect(
      locateDevice({ geolocation: f.geo, permissions: denied, secure: true }),
    ).rejects.toMatchObject({ code: 'denied', message: LOCATE_MESSAGES.denied })
    expect(f.geo.watchPosition).not.toHaveBeenCalled()
  })

  it('denegado al preguntar: no intenta el respaldo', async () => {
    const f = fakeGeo({ watch: (_ok, fail) => fail(err(1)) })
    await expect(
      locateDevice({ geolocation: f.geo, permissions: granted, secure: true }),
    ).rejects.toMatchObject({ code: 'denied' })
    expect(f.geo.getCurrentPosition).not.toHaveBeenCalled()
  })

  it('fallan las dos lecturas → error "no disponible" con explicación', async () => {
    const f = fakeGeo({ watch: (_ok, fail) => fail(err(2)), current: (_ok, fail) => fail(err(2)) })
    const e = await locateDevice({ geolocation: f.geo, permissions: granted, secure: true }).catch(
      (x: unknown) => x,
    )
    expect(e).toBeInstanceOf(LocateError)
    expect((e as LocateError).message).toMatch(/GPS/)
  })

  it('sin https o sin API: error claro', async () => {
    await expect(locateDevice({ secure: false })).rejects.toMatchObject({ code: 'insecure' })
    vi.stubGlobal('navigator', {})
    try {
      await expect(locateDevice({ secure: true })).rejects.toMatchObject({ code: 'unsupported' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('zoom según la precisión', () => {
    expect(zoomForAccuracy(10)).toBe(17)
    expect(zoomForAccuracy(200)).toBe(16)
    expect(zoomForAccuracy(1000)).toBe(14)
    expect(zoomForAccuracy(5000)).toBe(12)
  })
})
