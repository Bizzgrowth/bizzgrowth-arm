import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MEDIA_CONSTANTS } from '../config/constants'
import { decide, frameRgb, loadOnnxClassifier } from './moderation'
import { run } from './tools'

/*
 * Validación del clasificador con fotos reales, sin base de datos ni colas:
 *
 *   node dist/media-moderation.mjs [--expect sfw|nsfw] [--model <ruta>] <archivo|carpeta>…
 *   (producción: docker compose exec media node dist/media-moderation.mjs /ruta/conjunto)
 *
 * Imprime la probabilidad de contenido adulto y la decisión de cada archivo con los umbrales de
 * config/constants.ts (MODERATION_NSFW_REVIEW/REJECT). Con `--expect` resume aciertos: así se calibra con un conjunto PROPIO etiquetado
 * (fotos inmobiliarias reales = sfw; un conjunto de prueba con licencia para nsfw) sin enviar
 * nada a terceros. Las imágenes pasan por libvips (orientación, sRGB, 640 px) como en el
 * procesamiento real; sin libvips (equipo de desarrollo) las decodifica ffmpeg.
 */

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif|tiff?)$/i

async function expand(inputs: string[]): Promise<string[]> {
  const out: string[] = []
  for (const input of inputs) {
    const s = await stat(input).catch(() => null)
    if (!s) continue
    if (s.isDirectory()) {
      const names = (await readdir(input)).filter((n) => IMAGE_EXT.test(n)).sort()
      out.push(...names.map((n) => path.join(input, n)))
    } else out.push(input)
  }
  return out
}

async function hasVips(): Promise<boolean> {
  try {
    await run('vips', ['--version'], { timeoutMs: 10_000 })
    return true
  } catch {
    return false
  }
}

async function main() {
  const args = process.argv.slice(2)
  let expect: 'sfw' | 'nsfw' | null = null
  let model = process.env.MODERATION_MODEL_PATH
  const inputs: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    if (a === '--expect') expect = args[++i] === 'nsfw' ? 'nsfw' : 'sfw'
    else if (a === '--model') model = args[++i]
    else inputs.push(a)
  }
  const thresholds = {
    review: MEDIA_CONSTANTS.MODERATION_NSFW_REVIEW,
    reject: MEDIA_CONSTANTS.MODERATION_NSFW_REJECT,
  }
  const files = await expand(inputs)
  if (files.length === 0) {
    console.error('Uso: media-moderation [--expect sfw|nsfw] [--model ruta] <archivo|carpeta>…')
    process.exit(2)
  }
  const log = { info: () => {}, warn: console.warn, error: console.error }
  const classifier = await loadOnnxClassifier(model, log as never)
  if (!classifier) {
    console.error(`Sin modelo en ${model ?? '(MODERATION_MODEL_PATH vacío)'}`)
    process.exit(1)
  }
  const vips = await hasVips()
  const work = await mkdtemp(path.join(tmpdir(), 'moderacion-'))
  const counts = { approved: 0, review: 0, rejected: 0, error: 0 }
  let max = 0
  let sum = 0
  let ms = 0
  try {
    for (const file of files) {
      try {
        let input = file
        if (vips) {
          input = path.join(work, 'thumb.webp')
          await run('vipsthumbnail', [file, '--size', '640x640>', '-o', `${input}[Q=76]`], {
            timeoutMs: 60_000,
          })
        }
        const started = Date.now()
        const score = await classifier.score(await frameRgb(input))
        ms += Date.now() - started
        const v = decide(score, thresholds, 'image')
        counts[v.status]++
        max = Math.max(max, score)
        sum += score
        console.log(`${score.toFixed(4)}\t${v.status}\t${path.basename(file)}`)
      } catch (err) {
        counts.error++
        console.log(`-\terror\t${path.basename(file)}\t${String(err).slice(0, 120)}`)
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  const n = files.length - counts.error
  console.log(
    `\n${n} archivos · aprobadas ${counts.approved} · revisión ${counts.review} · rechazadas ${counts.rejected} · errores ${counts.error}`,
  )
  if (n > 0) {
    console.log(
      `probabilidad media ${(sum / n).toFixed(4)} · máxima ${max.toFixed(4)} · ${Math.round(ms / n)} ms por imagen · umbrales revisión ${thresholds.review} / rechazo ${thresholds.reject}`,
    )
  }
  if (expect && n > 0) {
    const ok = expect === 'sfw' ? counts.approved : counts.rejected + counts.review
    console.log(
      expect === 'sfw'
        ? `Esperado sfw: ${ok}/${n} publicadas sin intervención (${((100 * ok) / n).toFixed(1)} %); falsos positivos: ${n - ok}`
        : `Esperado nsfw: ${ok}/${n} detenidas (${((100 * ok) / n).toFixed(1)} %; rechazadas ${counts.rejected}); se habrían publicado: ${counts.approved}`,
    )
  }
}

await main()
