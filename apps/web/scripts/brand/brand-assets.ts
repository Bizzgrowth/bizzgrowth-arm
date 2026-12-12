/**
 * Genera TODOS los archivos de marca de Bizzgrowth ARM desde la geometría única
 * (`src/components/brand/geometry.ts`, que usa los trazos de `arm-trazos.ts`):
 * favicon, PNG, apple-touch-icon, maskable, manifest, SVG de cada versión del logo, imagen Open
 * Graph y las fotos del banner (AVIF + WebP).
 *
 *   node apps/web/scripts/brand/brand-assets.ts          (desde la raíz del repo; Node ≥ 24)
 *
 * Idempotente: sobrescribe los archivos de marca con el mismo contenido; las fotos del banner solo
 * se generan si faltan. Usa `sharp` (ya instalado en la raíz por la API). Fotos: copias del seed
 * con licencia Unsplash (ver `public/brand/CREDITOS.md`).
 */
import { access, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import {
  APP_ICON,
  BRAND_LOCKUPS,
  BRAND_NAME,
  type BrandInk,
  type BrandLayout,
  type BrandPart,
  BRAND_COLORS as C,
  fitTransform,
  INK_PALETTES,
  ISO_GRID,
  ISOTIPO_BBOX,
  ISOTIPO_PARTS,
  ISOTIPO_SMALL_BBOX,
  ISOTIPO_SMALL_PARTS,
} from '../../src/components/brand/geometry.ts'
import { OG_KICKER, OG_TITLE1, OG_TITLE2, type TextRun } from './og-text.ts'

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PUBLIC = join(WEB, 'public')
const BRAND = join(PUBLIC, 'brand')
const SEED = join(WEB, '..', 'api', 'src', 'db', 'seed', 'assets')

/* ───────────────────────────── SVG ───────────────────────────── */

/** Color de cada tinta; con opacidad cuando el gris no puede ser otro color (una tinta). */
type Palette = Record<BrandInk, string | readonly [string, number]>

/** Versiones de color de los archivos (nombre de archivo → colores por tinta). */
export const FILE_VARIANTS: Record<string, Palette> = {
  color: INK_PALETTES.color,
  oscuro: INK_PALETTES.oscuro,
  blanco: { navy: C.white, green: C.white, gray: [C.white, 0.55], descriptor: C.white },
  negro: { navy: '#000000', green: '#000000', gray: ['#000000', 0.5], descriptor: '#000000' },
}

/** Composiciones que se publican como archivo (las demás son alias: ver `BRAND_LOCKUPS`). */
const FILE_LAYOUTS: Partial<Record<BrandLayout, string>> = {
  isotipo: 'isotipo',
  horizontal: 'logo',
  line: 'logo-linea',
  wordmark: 'monograma',
}

const n = (v: number) => String(Math.round(v * 1000) / 1000)

function paint(palette: Palette, ink: BrandInk) {
  const c = palette[ink]
  return typeof c === 'string' ? `fill="${c}"` : `fill="${c[0]}" fill-opacity="${c[1]}"`
}

function paths(parts: BrandPart[], palette: Palette) {
  return parts
    .map(
      (p) =>
        `<path${p.transform ? ` transform="${p.transform}"` : ''}${p.evenOdd ? ' fill-rule="evenodd"' : ''} ${paint(palette, p.ink)} d="${p.d}"/>`,
    )
    .join('')
}

/** Composición como SVG autónomo (sin fondo), alto `height` en px (o sin tamaño si se omite). */
export function lockupSvg(layout: BrandLayout, palette: Palette, height?: number) {
  const { viewBox, parts } = BRAND_LOCKUPS[layout]
  const [, , w, h] = viewBox
  const size = height ? ` width="${n((height * w) / h)}" height="${height}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(n).join(' ')}"${size}><title>${BRAND_NAME}</title>${paths(parts, palette)}</svg>`
}

/** Isotipo simplificado (rejilla de 48) como SVG autónomo, para tamaños pequeños. */
function smallIsotipoSvg(palette: Palette) {
  const [x0, y0, x1, y1] = ISOTIPO_SMALL_BBOX
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}"><title>${BRAND_NAME}</title>${paths(ISOTIPO_SMALL_PARTS, palette)}</svg>`
}

/**
 * Ícono de app: baldosa azul de marca con el edificio en versión oscura. `shape`: `tile` (baldosa
 * redondeada, fondo transparente), `square` (a sangre: iOS y maskable recortan ellos mismos).
 * `simple`: isotipo simplificado (favicons de 16–48 px). `scale`: tamaño del edificio dentro.
 */
export function appIconSvg({
  size = ISO_GRID,
  shape = 'tile',
  simple = false,
  scale = simple ? APP_ICON.smallScale : APP_ICON.scale,
}: {
  size?: number
  shape?: 'tile' | 'square'
  simple?: boolean
  scale?: number
}) {
  const g = ISO_GRID
  const rx = shape === 'tile' ? APP_ICON.radius : 0
  const t = fitTransform(simple ? ISOTIPO_SMALL_BBOX : ISOTIPO_BBOX, scale)
  const body = paths(simple ? ISOTIPO_SMALL_PARTS : ISOTIPO_PARTS, INK_PALETTES.oscuro)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g} ${g}" width="${size}" height="${size}"><title>${BRAND_NAME}</title><rect width="${g}" height="${g}" rx="${rx}" fill="${C.navy}"/><g transform="${t}">${body}</g></svg>`
}

/* ───────────────────────────── PNG ───────────────────────────── */

async function png(svg: string, file: string) {
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toFile(file)
}

/* ─────────────────────────── Open Graph ─────────────────────────── */

const OG_W = 1200
const OG_H = 630

function run(t: TextRun, x: number, capTop: number, cap: number, fill: string, opacity = 1) {
  const k = cap / 100
  return `<path transform="translate(${n(x - t.bbox[0] * k)} ${n(capTop)}) scale(${n(k)})" fill="${fill}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ''} d="${t.d}"/>`
}

/**
 * Plantilla de la imagen para compartir (1200 × 630): foto a sangre, velo Noche desde la izquierda,
 * logo completo en versión oscura, filete verde, titular en serif y categorías. A la derecha, el
 * edificio a gran escala en línea de plano verde claro.
 */
export function ogOverlaySvg() {
  const logo = BRAND_LOCKUPS.horizontal
  const [lx, ly, , lh] = logo.viewBox
  const logoH = 132
  const k = logoH / lh
  const left = 88
  const top = 72
  // Motivo: contorno del edificio a gran escala, recortado abajo a la derecha (línea de plano).
  const [bx0, by0, , by1] = ISOTIPO_BBOX
  const motifScale = 560 / (by1 - by0)
  const motifPaths = ISOTIPO_PARTS.map(
    (p) =>
      `<path fill-rule="evenodd" d="${p.d}" fill="none" stroke="${C.greenLight}" stroke-width="${n(1.3 / motifScale)}"/>`,
  ).join('')
  const motif = `<g transform="translate(${OG_W - 420} ${OG_H - 520}) scale(${n(motifScale)}) translate(${n(-bx0)} ${n(-by0)})" opacity="0.5">${motifPaths}</g>`
  const titleTop = top + logoH + 84
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_W}" height="${OG_H}" viewBox="0 0 ${OG_W} ${OG_H}">
<defs>
<linearGradient id="v" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.night}" stop-opacity="0.96"/><stop offset="0.45" stop-color="${C.night}" stop-opacity="0.84"/><stop offset="1" stop-color="${C.night}" stop-opacity="0.1"/></linearGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0.55" stop-color="${C.night}" stop-opacity="0"/><stop offset="1" stop-color="${C.night}" stop-opacity="0.7"/></linearGradient>
</defs>
<rect width="${OG_W}" height="${OG_H}" fill="url(#v)"/><rect width="${OG_W}" height="${OG_H}" fill="url(#b)"/>
${motif}
<g transform="translate(${left} ${top}) scale(${n(k)}) translate(${n(-lx)} ${n(-ly)})">${paths(logo.parts, INK_PALETTES.oscuro)}</g>
<rect x="${left}" y="${titleTop - 40}" width="72" height="2" fill="${C.greenLight}"/>
${run(OG_TITLE1, left, titleTop, 40, C.white)}
${run(OG_TITLE2, left, titleTop + 64, 40, C.white)}
${run(OG_KICKER, left, OG_H - 80, 11, C.greenLight)}
<rect x="0.5" y="0.5" width="${OG_W - 1}" height="${OG_H - 1}" fill="none" stroke="${C.greenLight}" stroke-opacity="0.25"/>
</svg>`
}

async function og(file: string) {
  const photo = await sharp(join(SEED, 'hero-ciudad-01.webp'))
    .resize(OG_W, OG_H, { fit: 'cover', position: 'right' })
    .toBuffer()
  await sharp(photo)
    .composite([{ input: Buffer.from(ogOverlaySvg()) }])
    .jpeg({ quality: 84, mozjpeg: true })
    .toFile(file)
}

/* ───────────────────────────── Banner ───────────────────────────── */

/** Fotos del banner: nombre público → archivo del seed y anchos generados. */
export const BANNER_PHOTOS = {
  'medellin-noche': { src: 'hero-ciudad-01', widths: [640, 960, 1280, 1600] },
  'medellin-dia': { src: 'hero-ciudad-03', widths: [640, 960, 1280, 1600] },
  'torre-atardecer': { src: 'apartamento-exterior-02', widths: [640, 960, 1280] },
} as const

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  )

async function banner(dir: string) {
  for (const [name, { src, widths }] of Object.entries(BANNER_PHOTOS)) {
    for (const w of widths) {
      const base = sharp(join(SEED, `${src}.webp`)).resize({ width: w })
      for (const [ext, encode] of [
        ['avif', (s: sharp.Sharp) => s.avif({ quality: 50, effort: 6 })],
        ['webp', (s: sharp.Sharp) => s.webp({ quality: 72, effort: 6 })],
      ] as const) {
        const file = join(dir, `${name}-${w}.${ext}`)
        if (!(await exists(file))) await encode(base.clone()).toFile(file)
      }
    }
  }
}

/* ───────────────────────────── Manifest ───────────────────────────── */

const manifest = {
  name: BRAND_NAME,
  short_name: 'ARM',
  description:
    'CRM inmobiliario con inteligencia artificial: portal, leads, citas y asistente de WhatsApp',
  lang: 'es-CO',
  start_url: '/dashboard',
  scope: '/',
  display: 'standalone',
  background_color: C.background,
  theme_color: C.navy,
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
  ],
}

/* ───────────────────────────── Principal ───────────────────────────── */

async function main() {
  const svgDir = join(BRAND, 'svg')
  const bannerDir = join(BRAND, 'banner')
  await mkdir(svgDir, { recursive: true })
  await mkdir(bannerDir, { recursive: true })

  // Favicon SVG (baldosa, isotipo simplificado: el navegador lo pinta a 16–32 px) y PNG.
  await writeFile(join(PUBLIC, 'favicon.svg'), appIconSvg({ simple: true }))
  for (const s of [16, 32, 48]) {
    await png(appIconSvg({ size: s, simple: true }), join(PUBLIC, `favicon-${s}.png`))
  }
  await png(appIconSvg({ size: 192 }), join(PUBLIC, 'icon-192.png'))
  await png(appIconSvg({ size: 512 }), join(PUBLIC, 'icon-512.png'))
  await png(
    appIconSvg({ size: 180, shape: 'square', scale: APP_ICON.appleScale }),
    join(PUBLIC, 'apple-touch-icon.png'),
  )
  await png(
    appIconSvg({ size: 512, shape: 'square', scale: APP_ICON.maskableScale }),
    join(PUBLIC, 'icon-maskable-512.png'),
  )
  await writeFile(join(PUBLIC, 'site.webmanifest'), `${JSON.stringify(manifest, null, 2)}\n`)

  // SVG de cada composición y versión de color + isotipo simplificado + ícono de app.
  for (const [layout, file] of Object.entries(FILE_LAYOUTS) as [BrandLayout, string][]) {
    for (const [variant, palette] of Object.entries(FILE_VARIANTS)) {
      await writeFile(join(svgDir, `arm-${file}-${variant}.svg`), lockupSvg(layout, palette))
    }
  }
  for (const [variant, palette] of Object.entries(FILE_VARIANTS)) {
    await writeFile(join(svgDir, `arm-isotipo-simple-${variant}.svg`), smallIsotipoSvg(palette))
  }
  await writeFile(join(svgDir, 'arm-icono-app.svg'), appIconSvg({ size: 512 }))

  await og(join(BRAND, 'og-arm.jpg'))
  await banner(bannerDir)
  console.log('Marca generada en', PUBLIC)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main()
}
