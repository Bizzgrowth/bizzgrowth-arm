import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  audioDurationMs,
  audioWaveform,
  detectOpusEncoder,
  toM4a,
  toVoiceOgg,
} from '../../src/media-worker/message/convert'
import {
  planAudio,
  planImage,
  planVideo,
  siblingKey,
  sniffAudio,
  videoNeedsTranscode,
  waveformFromPcm,
} from '../../src/media-worker/message/plan'

/*
 * servicio `media`, multimedia de la Bandeja: firmas de audio (demuxer FORZADO, SEC-08),
 * qué versiones se crean y, con ffmpeg REAL (si está instalado): OGG/Opus → M4A para Safari/iOS,
 * WebM del navegador → nota de voz OGG/Opus, duración y forma de onda.
 */

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : p)))

describe('decisiones puras', () => {
  it('reconoce cada contenedor de audio por su firma (y rechaza lo desconocido)', () => {
    expect(sniffAudio(bytes('OggS', new Array(20).fill(0)))).toBe('ogg')
    expect(sniffAudio(bytes([0x1a, 0x45, 0xdf, 0xa3], new Array(20).fill(0)))).toBe('matroska')
    expect(sniffAudio(bytes([0, 0, 0, 32], 'ftypM4A ', new Array(12).fill(0)))).toBe('mov')
    expect(sniffAudio(bytes('ID3', new Array(20).fill(0)))).toBe('mp3')
    expect(sniffAudio(bytes([0xff, 0xf1], new Array(20).fill(0)))).toBe('aac')
    expect(sniffAudio(bytes('#!AMR\n', new Array(20).fill(0)))).toBe('amr')
    expect(sniffAudio(bytes('RIFF', [0, 0, 0, 0], 'WAVE', new Array(12).fill(0)))).toBe('wav')
    expect(sniffAudio(bytes('<html><script>', new Array(20).fill(0)))).toBeNull()
    expect(sniffAudio(bytes('#EXTM3U\nhttp://x', new Array(20).fill(0)))).toBeNull()
  })

  it('versiones: M4A para OGG/WebM/AMR; nota de voz OGG solo al enviar; HEIC con vista previa', () => {
    const ogg = bytes('OggS', new Array(20).fill(0))
    const webm = bytes([0x1a, 0x45, 0xdf, 0xa3], new Array(20).fill(0))
    expect(planAudio(ogg, { outbound: false, voice: true })).toEqual({
      demuxer: 'ogg',
      play: true,
      voice: false,
    })
    expect(planAudio(webm, { outbound: true, voice: true })).toEqual({
      demuxer: 'matroska',
      play: true,
      voice: true,
    })
    const heic = bytes([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic')
    expect(planImage(heic, false)).toMatchObject({ format: 'heic', preview: true, send: false })
    expect(planImage(heic, true)).toMatchObject({ send: true })
    expect(
      planImage(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 0]), true),
    ).toMatchObject({
      preview: false,
      send: false,
    })
    expect(planVideo(bytes([0, 0, 0, 20], 'ftypqt  ', [0, 0, 0, 0]))).toEqual({ demuxer: 'mov' })
    expect(videoNeedsTranscode('mov', 'hevc')).toBe(true)
    expect(videoNeedsTranscode('mov', 'h264')).toBe(false)
    expect(videoNeedsTranscode('matroska', 'h264')).toBe(true)
  })

  it('forma de onda normalizada (0–100) y claves hermanas del original', () => {
    const pcm = new Uint8Array(400)
    const view = new DataView(pcm.buffer)
    for (let i = 0; i < 200; i++) view.setInt16(i * 2, i < 100 ? 1000 : 16000, true)
    const wave = waveformFromPcm(pcm, 4)
    expect(wave).toEqual([6, 6, 100, 100])
    expect(waveformFromPcm(new Uint8Array(), 3)).toEqual([0, 0, 0])
    expect(siblingKey('t/whatsapp/out/abc.webm', 'voice.ogg')).toBe('t/whatsapp/out/abc-voice.ogg')
  })
})

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('conversiones con ffmpeg real', () => {
  let work = ''
  let ogg = ''
  let webm = ''
  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'audio-'))
    const encoder = await detectOpusEncoder()
    ogg = path.join(work, 'in.ogg')
    webm = path.join(work, 'in.webm')
    const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']
    const opus =
      encoder === 'libopus' ? ['-c:a', 'libopus'] : ['-c:a', 'opus', '-strict', '-2', '-ac', '2']
    execFileSync('ffmpeg', ['-v', 'error', ...tone, ...opus, '-y', ogg])
    execFileSync('ffmpeg', ['-v', 'error', ...tone, ...opus, '-f', 'webm', '-y', webm])
  })
  afterAll(async () => {
    await rm(work, { recursive: true, force: true })
  })

  it('OGG/Opus de WhatsApp → M4A (AAC) reproducible en Safari, con duración y onda', async () => {
    expect(await audioDurationMs(ogg, 'ogg')).toBeGreaterThan(1800)
    const wave = await audioWaveform(ogg, 'ogg')
    expect(wave).toHaveLength(48)
    expect(Math.max(...(wave ?? []))).toBe(100)
    const m4a = await toM4a(ogg, 'ogg', work)
    const head = await readFile(m4a)
    expect(head.subarray(4, 8).toString('latin1')).toBe('ftyp')
  })

  it('WebM del navegador → nota de voz OGG/Opus mono', async () => {
    const out = await toVoiceOgg(webm, 'matroska', work)
    const head = await readFile(out)
    expect(head.subarray(0, 4).toString('latin1')).toBe('OggS')
    const probe = execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_streams',
      '-of',
      'json',
      out,
    ]).toString()
    expect(probe).toContain('"codec_name": "opus"')
    expect(probe).toContain('"channels": 1')
  })

  it('un "audio" que es una lista HLS no se abre (demuxer forzado)', async () => {
    const { writeFile } = await import('node:fs/promises')
    const fake = path.join(work, 'fake.ogg')
    await writeFile(fake, '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n')
    await expect(audioDurationMs(fake, 'ogg')).rejects.toThrow()
  })
})

// Se omite sin libvips (máquina de desarrollo); corre en la imagen `media`.
describe.skipIf(!has('vipsthumbnail'))('fotos HEIC del iPhone con libvips real', () => {
  it('HEIC → vista previa WebP, miniatura y JPEG para enviar, sin GPS', async () => {
    const { HEIC_96x64_GPS } = await import('../support/media-fixtures')
    const { writeFile } = await import('node:fs/promises')
    const { imageForSending, imagePreview, imageThumb } = await import(
      '../../src/media-worker/message/convert'
    )
    const work = await mkdtemp(path.join(tmpdir(), 'heic-'))
    try {
      const heic = path.join(work, 'foto.heic')
      await writeFile(heic, Buffer.from(HEIC_96x64_GPS, 'base64'))
      const preview = await readFile(await imagePreview(heic, work))
      expect(preview.subarray(8, 12).toString('latin1')).toBe('WEBP')
      await imageThumb(heic, work, false)
      const jpg = await readFile(await imageForSending(heic, work))
      expect([...jpg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff])
      const meta = execFileSync('vipsheader', ['-a', path.join(work, 'send.jpg')]).toString()
      expect(meta).not.toMatch(/gps/i)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })
})
