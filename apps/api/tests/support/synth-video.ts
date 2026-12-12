import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { ppm } from './image-builders'

/*
 * Video sintético de prueba SIN `-f lavfi`: la imagen `media` compila ffmpeg con
 * `--disable-avdevice` (7.3), así que `lavfi`/`testsrc` no existen ahí. Se repite un cuadro PPM
 * propio (degradado) con el demuxer `image2`, que sí está en cualquier ffmpeg.
 */
export function synthVideo(
  out: string,
  opts: { width: number; height: number; seconds: number; args?: string[] },
): void {
  const frame = `${out}.frame.ppm`
  writeFileSync(
    frame,
    ppm(opts.width, opts.height, (x, y) => [(x * 3) % 256, (y * 5) % 256, 96]),
  )
  execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-f', 'image2', '-c:v', 'ppm', '-loop', '1', '-framerate', '10'],
      ...['-t', String(opts.seconds), '-i', frame, ...(opts.args ?? []), '-y', out],
    ],
    { stdio: 'ignore' },
  )
}
