/**
 * Herramienta de un solo uso: convierte las fotos originales (JPG) descargadas a WebP
 * optimizado (máx. 1280 px de ancho; 1600 px las `hero-*`; calidad ~72-76) en `../assets/`.
 *
 * Uso: node src/db/seed/tools/optimizar-imagenes.mjs <carpeta-origen> [--hoja <salida.jpg>]
 *   --hoja genera además una hoja de contactos numerada para revisar las fotos.
 * Las fotos y su licencia están registradas en `../assets/CREDITOS.md`.
 */
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const origen = process.argv[2]
if (!origen) throw new Error('Falta la carpeta de origen')
const destino = fileURLToPath(new URL('../assets/', import.meta.url))
mkdirSync(destino, { recursive: true })

const archivos = readdirSync(origen)
  .filter((f) => f.endsWith('.jpg'))
  .sort()

for (const f of archivos) {
  const salida = join(destino, `${basename(f, '.jpg')}.webp`)
  await sharp(join(origen, f))
    .rotate()
    // Las fotos "hero" van a 1600 px; el resto a 1280 px para mantener el peso bajo.
    .resize({ width: f.startsWith('hero-') ? 1600 : 1280, withoutEnlargement: true })
    .webp({ quality: f.startsWith('hero-') ? 76 : 72 })
    .toFile(salida)
  console.log(`${basename(salida)} ${Math.round(statSync(salida).size / 1024)} KB`)
}

const i = process.argv.indexOf('--hoja')
if (i > 0) {
  const cols = 4
  const w = 400
  const h = 260
  const celdas = await Promise.all(
    archivos.map(async (f, n) => ({
      input: await sharp(join(origen, f))
        .resize(w, h, { fit: 'cover' })
        .composite([
          {
            input: Buffer.from(
              `<svg width="${w}" height="26"><rect width="${w}" height="26" fill="black"/><text x="6" y="18" font-size="15" fill="white">${n} ${basename(f, '.jpg')}</text></svg>`,
            ),
            gravity: 'south',
          },
        ])
        .toBuffer(),
      left: (n % cols) * w,
      top: Math.floor(n / cols) * h,
    })),
  )
  await sharp({
    create: {
      width: cols * w,
      height: Math.ceil(archivos.length / cols) * h,
      channels: 3,
      background: '#fff',
    },
  })
    .composite(celdas)
    .jpeg({ quality: 70 })
    .toFile(process.argv[i + 1])
}
