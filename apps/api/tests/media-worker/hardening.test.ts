import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { imageLimitError, imageLimitsFromEnv, sniffContainer } from '../../src/media-worker/limits'
import { frameRgb } from '../../src/media-worker/moderation'
import { jobDeadline } from '../../src/media-worker/processor'
import { ffprobe, run } from '../../src/media-worker/tools'
import { synthVideo } from '../support/synth-video'

/*
 * SEC-08 / SEC-09 con archivos maliciosos reales (ffmpeg del equipo o de la imagen `media`).
 *  - Lista HLS disfrazada de video que apunta a OTRO archivo del servidor: sin formato forzado
 *    ffprobe la sigue (así era antes); con `-f <firma>` + `-protocol_whitelist` no.
 *  - Lista que apunta a una URL: ni siquiera con el demuxer HLS se permite salir a la red.
 *  - Bomba de descompresión PNG (20 000 × 20 000 px en ~50 KB): se rechaza por la cabecera.
 */

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const HAS_FFMPEG = has('ffmpeg') && has('ffprobe')

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'inmo-sec08-'))
})
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

/** PNG válido de `w × h` en escala de grises de 1 bit, todo negro (comprime casi a nada). */
function pngBomb(w: number, h: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf: Buffer) => {
    let c = 0xffffffff
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 1 // bits por muestra
  ihdr[9] = 0 // escala de grises
  const row = 1 + Math.ceil(w / 8)
  const raw = Buffer.alloc(row * h) // filtro 0 + ceros
  return Uint8Array.from(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
}

describe('SEC-09: bomba de descompresión', () => {
  it('20 000 × 20 000 px en pocos KB: la firma es PNG válida y el límite la rechaza por la cabecera', () => {
    const bomb = pngBomb(20_000, 20_000)
    expect(bomb.length).toBeLessThan(200_000)
    expect(sniffContainer(bomb)).toEqual({ kind: 'image', format: 'png' })
    // Lo que lee `vipsheader` (solo la cabecera) → rechazo antes de decodificar 400 MP.
    const width = Buffer.from(bomb).readUInt32BE(16)
    const height = Buffer.from(bomb).readUInt32BE(20)
    expect(
      imageLimitError(
        { width, height, pages: 1 },
        imageLimitsFromEnv({ MEDIA_IMAGE_MAX_MEGAPIXELS: 100 }),
      ),
    ).toMatch(/demasiado grande/)
  })
})

describe('SEC-09: plazo del trabajo', () => {
  it('vence, cancela los procesos y se puede ampliar', async () => {
    const d = jobDeadline(undefined, 20)
    await new Promise((r) => setTimeout(r, 60))
    expect(d.timedOut()).toBe(true)
    expect(d.signal.aborted).toBe(true)
    await expect(run('node', ['-e', '1'], { signal: d.signal })).rejects.toThrow(/cancelado/)
    d.dispose()

    const e = jobDeadline(undefined, 20)
    e.extend(10_000)
    await new Promise((r) => setTimeout(r, 60))
    expect(e.timedOut()).toBe(false)
    e.dispose()

    const parent = new AbortController()
    const f = jobDeadline(parent.signal, 10_000)
    parent.abort()
    expect(f.signal.aborted).toBe(true)
    expect(f.timedOut()).toBe(false)
    f.dispose()
  })
})

describe.skipIf(!HAS_FFMPEG)('SEC-08: listas de reproducción disfrazadas (ffmpeg real)', () => {
  let secretTs = ''
  let playlist = ''
  let urlPlaylist = ''

  beforeAll(async () => {
    // "Archivo de otro tenant" en el disco del servidor: un video MPEG-TS de 1 s.
    secretTs = path.join(dir, 'secreto-de-otro-tenant.ts')
    synthVideo(secretTs, { width: 160, height: 120, seconds: 1, args: ['-f', 'mpegts'] })
    // Subido como "video.mp4": una playlist HLS que apunta a ese archivo.
    playlist = path.join(dir, 'video.mp4')
    await writeFile(
      playlist,
      `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXTINF:1.0,\n${secretTs.split(path.sep).join('/')}\n#EXT-X-ENDLIST\n`,
    )
    urlPlaylist = path.join(dir, 'remoto.mp4')
    await writeFile(
      urlPlaylist,
      '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1.0,\nhttp://127.0.0.1:9/robado.ts\n#EXT-X-ENDLIST\n',
    )
  })

  it('la firma no es de ningún video: el servicio la rechaza antes de llamar a ffmpeg', async () => {
    expect(sniffContainer(new Uint8Array(await readFile(playlist)))).toBeNull()
  })

  it('sin formato forzado, ffprobe adivina por el contenido/extensión y SIGUE la lista (riesgo)', async () => {
    // ffmpeg ≥ 7.1 solo detecta HLS por la extensión `.m3u8`; antes de forzar el formato la
    // protección dependía de esa heurística y del nombre del archivo en el disco.
    const m3u8 = path.join(dir, 'lista.m3u8')
    await writeFile(m3u8, await readFile(playlist))
    const out = execFileSync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', m3u8],
      { encoding: 'utf8' },
    )
    const json = JSON.parse(out) as { format: { format_name: string }; streams: unknown[] }
    expect(json.format.format_name).toBe('hls')
    // Leyó el video del OTRO archivo (sus pistas aparecen).
    expect(json.streams.length).toBeGreaterThan(0)
    // Con el formato forzado (lo que hace ahora el servicio) no lo abre.
    await expect(ffprobe(m3u8, { demuxer: 'mov' })).rejects.toThrow(/No se pudo leer el video/)
  })

  it('con el formato forzado por la firma y solo protocolos locales, falla como archivo dañado', async () => {
    await expect(ffprobe(playlist, { demuxer: 'mov' })).rejects.toThrow(/No se pudo leer el video/)
    await expect(ffprobe(playlist, { demuxer: 'mpegts' })).rejects.toThrow(
      /No se pudo leer el video/,
    )
    await expect(frameRgb(playlist, { demuxer: 'mov' })).rejects.toThrow()
  })

  it('una lista que apunta a una URL no sale a la red ni con el demuxer HLS', async () => {
    await expect(
      run('ffmpeg', [
        '-hide_banner',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'hls',
        '-i',
        urlPlaylist,
        '-f',
        'null',
        '-',
      ]),
    ).rejects.toThrow(/not on whitelist|Protocol|Invalid data/i)
  })

  it('un video legítimo sí se lee con el formato forzado', async () => {
    const mp4 = path.join(dir, 'bueno.mp4')
    synthVideo(mp4, { width: 320, height: 240, seconds: 1, args: ['-pix_fmt', 'yuv420p'] })
    const head = new Uint8Array(await readFile(mp4)).subarray(0, 4096)
    const sniff = sniffContainer(head)
    expect(sniff).toEqual({ kind: 'video', demuxer: 'mov' })
    const probe = await ffprobe(mp4, { demuxer: 'mov' })
    expect(probe).toMatchObject({ width: 320, height: 240 })
    expect(probe.fps).toBe(10)
    expect((await frameRgb(mp4, { demuxer: 'mov', atSec: 0.5 })).length).toBe(384 * 384 * 3)
  })
})
