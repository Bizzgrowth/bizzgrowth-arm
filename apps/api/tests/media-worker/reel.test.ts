import { describe, expect, it } from 'vitest'
import { layout, motion, type ReelSpec, reelCommand } from '../../src/media-worker/reel/filter'
import {
  cleanText,
  fitFontSize,
  parseReelJob,
  photoDemuxer,
  REEL,
  type ReelTexts,
  reelOutputKey,
  timeline,
  videoKbps,
  wrapText,
} from '../../src/media-worker/reel/plan'
import { storedPng } from '../support/image-builders'

/*
 * Video para estados / reels: decisiones PURAS (sin ffmpeg). El trabajo que llega de la cola
 * se valida (solo archivos de la MISMA inmobiliaria, salida fija en la carpeta privada del chat), el
 * filtro nunca lleva textos (van en archivos con `expansion=none`), las fotos van con su demuxer
 * forzado y el resultado es 9:16 H.264 + AAC en silencio, acotado para WhatsApp.
 */

const T = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const V = '33333333-3333-4333-8333-333333333333'

const texts: ReelTexts = {
  kicker: 'En venta · Apartamento',
  title: 'Apartamento Mirador del Parque con vista',
  price: '$450.000.000',
  zone: 'Chapinero · Bogotá',
  facts: '3 hab. · 2 baños · 85 m² · 1 parq.',
  highlight: '¡Estrena!',
  cta: 'Agenda tu visita',
}

const job = (over: Record<string, unknown> = {}) => ({
  videoId: V,
  tenantId: T,
  photos: [`${T}/properties/a/image.webp`, `${T}/properties/b/image.webp`],
  logo: `${T}/branding/logo.png`,
  seconds: 20,
  texts,
  output: reelOutputKey(T, V),
  ...over,
})

const spec = (over: Partial<ReelSpec> = {}): ReelSpec => ({
  photos: ['webp_pipe', 'jpeg_pipe', 'png_pipe'],
  logo: 'png_pipe',
  seconds: 20,
  texts,
  fonts: { bold: 'bold.ttf', semibold: 'semibold.ttf', extrabold: 'extrabold.ttf' },
  preset: 'faster',
  crf: 23,
  threads: 0,
  ...over,
})

describe('trabajo de la cola (parseReelJob)', () => {
  it('acepta el trabajo de la misma inmobiliaria y limpia los textos', () => {
    const ok = parseReelJob(job({ texts: { ...texts, title: '  Mirador\n\tdel parque  ' } }))
    expect(ok?.photos).toHaveLength(2)
    expect(ok?.logo).toBe(`${T}/branding/logo.png`)
    expect(ok?.texts.title).toBe('Mirador del parque')
  })

  it('descarta fotos y logo de OTRA inmobiliaria, originales con EXIF y rutas raras', () => {
    const r = parseReelJob(
      job({
        photos: [
          `${OTHER}/properties/x/image.webp`,
          `${T}/properties/y/source.jpg`,
          `${T}/../${OTHER}/a.webp`,
          'seed/demo/sala.webp',
          `${T}/properties/z/image.webp`,
        ],
        logo: `${OTHER}/branding/logo.png`,
      }),
    )
    expect(r?.photos).toEqual(['seed/demo/sala.webp', `${T}/properties/z/image.webp`])
    expect(r?.logo).toBeNull()
  })

  it('rechaza sin fotos válidas, con más de 8, sin título o con otra salida', () => {
    expect(parseReelJob(job({ photos: [`${OTHER}/p/image.webp`] }))).toBeNull()
    expect(parseReelJob(job({ photos: Array(9).fill(`${T}/p/image.webp`) }))).toBeNull()
    expect(parseReelJob(job({ texts: { ...texts, title: '   ' } }))).toBeNull()
    expect(parseReelJob(job({ output: `${T}/properties/x/video.mp4` }))).toBeNull()
    expect(parseReelJob(job({ output: reelOutputKey(OTHER, V) }))).toBeNull()
    expect(parseReelJob(job({ videoId: 'no-es-uuid' }))).toBeNull()
  })

  it('la duración queda entre 15 y 30 s', () => {
    expect(parseReelJob(job({ seconds: 90 }))?.seconds).toBe(30)
    expect(parseReelJob(job({ seconds: 3 }))?.seconds).toBe(15)
    expect(parseReelJob(job({ seconds: 'x' }))?.seconds).toBe(REEL.defaultSeconds)
  })
})

describe('piezas puras', () => {
  it('demuxer forzado por la firma de la foto (no por la extensión)', () => {
    expect(photoDemuxer(storedPng(2, 2, () => [1, 2, 3]))).toBe('png_pipe')
    expect(photoDemuxer(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
      'jpeg_pipe',
    )
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')
    expect(photoDemuxer(webp)).toBe('webp_pipe')
    expect(photoDemuxer(new TextEncoder().encode('GIF89a......'))).toBeNull()
  })

  it('línea del tiempo: la suma menos los fundidos da la duración pedida', () => {
    const t = timeline(4, 20)
    expect(t.fade).toBe(REEL.fade)
    expect(t.per * 4 - t.fade * 3).toBeCloseTo(20, 2)
    expect(t.offsets).toHaveLength(3)
    expect(t.offsets[0]).toBeCloseTo(t.per - t.fade, 2)
    expect(timeline(1, 15)).toMatchObject({ per: 15, fade: 0, offsets: [] })
  })

  it('textos: una sola línea limpia, ajuste por palabras y tamaño que cabe', () => {
    expect(cleanText('a\u0000b c', 10)).toBe('a b c')
    expect(cleanText('x'.repeat(50), 10)).toHaveLength(10)
    expect(cleanText('   ', 10)).toBeNull()
    // Equilibradas: no «Apartamento Mirador del / Parque con vista».
    expect(wrapText('Apartamento Mirador del Parque con vista', 26, 2)).toEqual([
      'Apartamento Mirador',
      'del Parque con vista',
    ])
    expect(wrapText('Apartamento 101', 26, 2)).toEqual(['Apartamento 101'])
    expect(wrapText('uno dos tres cuatro cinco seis siete', 8, 2)[1]?.endsWith('…')).toBe(true)
    const big = fitFontSize('$1.250.000.000 /mes', 104, 60, 936)
    expect(big * 0.6 * '$1.250.000.000 /mes'.length).toBeLessThanOrEqual(936)
    expect(fitFontSize('$1', 104, 60, 936)).toBe(104)
  })

  it('tasa de video: 30 s caben en el tope de WhatsApp; el segundo intento baja', () => {
    const kbps = videoKbps(30)
    expect(((kbps + 48) * 1000 * 30) / 8).toBeLessThanOrEqual(REEL.targetBytes)
    expect(videoKbps(15)).toBe(REEL.maxKbps)
    expect(videoKbps(30, 0.7)).toBeLessThan(kbps)
  })

  it('movimiento alternado: acercar, alejar y recorrer', () => {
    expect(motion(0, 90)).toContain("z='1+0.12*on/90'")
    expect(motion(1, 90)).toContain("z='1.12-0.12*on/90'")
    expect(motion(2, 90)).toContain("x='(iw-iw/zoom)*on/90'")
  })

  it('maqueta: dentro del margen seguro de WhatsApp y el cierre al final', () => {
    const { items, scrimTop } = layout(texts, 20)
    for (const t of items) {
      expect(t.y).toBeGreaterThanOrEqual(REEL.safeTop)
      expect(t.y + t.size).toBeLessThanOrEqual(REEL.height - REEL.safeBottom)
    }
    expect(scrimTop).toBeGreaterThanOrEqual(REEL.height * 0.35)
    const cta = items.find((t) => t.content === 'Agenda tu visita')
    expect(cta?.from).toBeCloseTo(20 - REEL.ctaSeconds, 2)
    expect(items.find((t) => t.content === '¡Estrena!')?.until).toBeCloseTo(20 - REEL.ctaSeconds, 2)
    expect(items.find((t) => t.content === 'EN VENTA · APARTAMENTO')).toBeTruthy()
  })
})

describe('comando de ffmpeg', () => {
  it('9:16 H.264 High 4.0 + AAC en silencio, faststart, sin metadatos y con tope de tasa', () => {
    const { args } = reelCommand(spec())
    const a = args.join(' ')
    expect(a).toContain('-protocol_whitelist file,pipe')
    expect(a).toContain(
      '-f webp_pipe -i p0 -f jpeg_pipe -i p1 -f png_pipe -i p2 -f png_pipe -i logo',
    )
    expect(a).toContain('anullsrc=channel_layout=stereo')
    expect(a).toContain('-map [aud]')
    // Sin `-f lavfi`: la imagen `media` compila ffmpeg sin avdevice.
    expect(a).not.toContain('lavfi')
    expect(a).toContain('s=1080x1920:fps=30')
    expect(a).toContain('-c:v libx264 -preset faster -crf 23')
    expect(a).toContain(`-maxrate ${videoKbps(20)}k`)
    expect(a).toContain('-profile:v high -level:v 4.0 -pix_fmt yuv420p -color_range tv -c:a aac')
    expect(a).toContain('-map_metadata -1 -movflags +faststart out.mp4')
    expect(a).toContain('-t 20')
    const graph = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(graph.match(/xfade=transition=fade/g)).toHaveLength(2)
    expect(graph).toContain('[3:v]scale=w=300:h=110')
    expect(graph).toContain('overlay=x=72:y=120')
    expect(graph).toContain('fade=t=in:st=0:d=0.4')
    // Degradado continuo con alfa (no franjas), calculado: igual en cada ejecución.
    expect(graph).toContain('geq=r=0:g=0:b=0:a=205*(Y/(H-1))^0.75')
    expect(graph).toContain('eof_action=repeat[base]')
  })

  it('los textos NUNCA van en el filtro: archivos aparte con expansion=none', () => {
    const evil: ReelTexts = {
      ...texts,
      title: "Casa' [x]; drawtext=text=%{localtime}: hack",
      highlight: '%{eif:1+1:d}',
    }
    const { args, textFiles } = reelCommand(spec({ texts: evil }))
    const graph = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(graph).not.toContain('hack')
    expect(graph).not.toContain('localtime')
    expect(graph).not.toContain('eif')
    const draws = graph.match(/drawtext=/g) ?? []
    expect(draws.length).toBe(textFiles.length)
    expect(graph.match(/expansion=none/g)).toHaveLength(textFiles.length)
    expect(graph).toContain('textfile=t0.txt')
    expect(graph).toContain('fontfile=extrabold.ttf')
    expect(textFiles.map((f) => f.content)).toContain('%{eif:1+1:d}')
    expect(textFiles.some((f) => f.content.includes('%{localtime}'))).toBe(true)
  })

  it('sin fuentes (o sin drawtext): solo fotos y logo, sin archivos de texto', () => {
    const { args, textFiles } = reelCommand(spec({ fonts: null }))
    expect(args.join(' ')).not.toContain('drawtext')
    expect(textFiles).toEqual([])
  })

  it('una sola foto y sin logo: sin fundidos ni placa', () => {
    const { args } = reelCommand(spec({ photos: ['png_pipe'], logo: null, seconds: 15 }))
    const graph = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(graph).not.toContain('xfade')
    expect(graph).not.toContain('[logo]')
    expect(args.join(' ')).toContain('-map [aud]')
  })
})
