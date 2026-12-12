import { describe, expect, it } from 'vitest'
import { backfillableKey } from '../../src/media-worker/backfill'
import { hlsRenditions } from '../../src/media-worker/plan'
import {
  hlsArgs,
  hlsFolder,
  hlsFolderOf,
  variantPrefix,
  withOriginal,
} from '../../src/media-worker/renditions'

const T = '38d5b822-1226-53c3-a761-5d63e9d3059a'

describe('nombres de las versiones por ancho', () => {
  it('multimedia procesada: junto a la principal', () => {
    expect(variantPrefix(`${T}/properties/abc/image.webp`)).toBe(`${T}/properties/abc/image`)
    expect(variantPrefix(`${T}/properties/abc/poster.webp`)).toBe(`${T}/properties/abc/poster`)
  })
  it('fotos del seed y heredadas: subcarpeta variants/', () => {
    expect(variantPrefix('seed/casa-exterior-01.webp')).toBe('seed/variants/casa-exterior-01')
    expect(variantPrefix(`${T}/properties/f00.jpg`)).toBe(`${T}/properties/variants/f00`)
    expect(variantPrefix('foto.png')).toBe('variants/foto')
  })
})

describe('juego completo para srcset', () => {
  const vs = [
    { key: 'a-320.webp', width: 320, height: 213 },
    { key: 'a-640.webp', width: 640, height: 427 },
  ]
  it('agrega el original como mayor', () => {
    expect(
      withOriginal(vs, { key: 'a.webp', width: 1280, height: 854 }).map((v) => v.width),
    ).toEqual([320, 640, 1280])
  })
  it('un original gigante no entra si ya hay versión de 2560', () => {
    const big = [...vs, { key: 'a-2560.webp', width: 2560, height: 1707 }]
    expect(withOriginal(big, { key: 'a.jpg', width: 6000, height: 4000 }).at(-1)?.width).toBe(2560)
  })
})

describe('carpeta HLS', () => {
  it('junto al video, con sufijo aleatorio (URLs inmutables)', () => {
    const a = hlsFolder(`${T}/properties/abc/video.mp4`)
    const b = hlsFolder(`${T}/properties/abc/video.mp4`)
    expect(a).toMatch(new RegExp(`^${T}/properties/abc/hls-[0-9a-f]{8}$`))
    expect(a).not.toBe(b)
    expect(hlsFolderOf(`${a}/master.m3u8`)).toBe(a)
  })
})

describe('argumentos de ffmpeg para HLS', () => {
  const rs = hlsRenditions({ width: 1280, height: 720 })
  it('una pasada: split + escala por calidad, fMP4, segmentos de 4 s, maestra', () => {
    const args = hlsArgs({
      input: '/w/video.mp4',
      outDir: '/w/hls',
      renditions: rs,
      hasAudio: true,
      preset: 'faster',
      crf: 23,
    })
    const at = (flag: string) => args[args.indexOf(flag) + 1]
    expect(at('-filter_complex')).toBe(
      '[0:v]split=3[s0][s1][s2];[s0]scale=640:360:flags=lanczos,format=yuv420p[v0];' +
        '[s1]scale=960:540:flags=lanczos,format=yuv420p[v1];' +
        '[s2]scale=1280:720:flags=lanczos,format=yuv420p[v2]',
    )
    expect(at('-hls_segment_type')).toBe('fmp4')
    expect(at('-hls_time')).toBe('4')
    expect(at('-hls_playlist_type')).toBe('vod')
    expect(at('-master_pl_name')).toBe('master.m3u8')
    expect(at('-force_key_frames')).toBe('expr:gte(t,n_forced*4)')
    expect(at('-sc_threshold')).toBe('0')
    expect(at('-var_stream_map')).toBe('v:0,a:0,name:360p v:1,a:1,name:540p v:2,a:2,name:720p')
    expect(at('-maxrate:v:0')).toBe('900k')
    expect(at('-b:a:2')).toBe('128k')
    expect(args.at(-1)).toBe('/w/hls/%v/index.m3u8')
    expect(args).toContain('-map_metadata')
  })
  it('sin audio: solo video en cada calidad', () => {
    const args = hlsArgs({
      input: 'in.mp4',
      outDir: 'out',
      renditions: rs.slice(0, 1),
      hasAudio: false,
      preset: 'faster',
      crf: 23,
    })
    expect(args).not.toContain('0:a:0')
    expect(args).not.toContain('-c:a')
    expect(args[args.indexOf('-var_stream_map') + 1]).toBe('v:0,name:360p')
  })
})

describe('relleno: qué URLs heredadas se procesan', () => {
  it('seed y propias del tenant', () => {
    expect(backfillableKey('seed/casa-01.webp', T)).toBe(true)
    expect(backfillableKey(`${T}/properties/f.jpg`, T)).toBe(true)
  })
  it('nunca de otro tenant, originales privados ni las propias versiones', () => {
    expect(backfillableKey('11111111-1111-1111-1111-111111111111/properties/f.jpg', T)).toBe(false)
    expect(backfillableKey(`${T}/properties/abc/source.heic`, T)).toBe(false)
    expect(backfillableKey('seed/variants/casa-01-640.webp', T)).toBe(false)
    expect(backfillableKey(`${T}/properties/abc/image-320.webp`, T)).toBe(false)
    expect(backfillableKey(`${T}/logos/logo.png`, T)).toBe(false)
    expect(backfillableKey(null, T)).toBe(false)
  })
})
