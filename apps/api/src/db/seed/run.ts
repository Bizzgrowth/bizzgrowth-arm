/**
 * CLI del seed de desarrollo: `npm run db:seed` (workspace apps/api).
 * Se niega a correr con NODE_ENV=production. Usa DATABASE_ADMIN_URL (app_admin).
 * Si STORAGE_LOCAL_PATH está definida, copia las imágenes de ejemplo a
 * `<STORAGE_LOCAL_PATH>/seed/` (servidas como /media/seed/*.webp).
 */
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDb } from '../client'
import { SEED_MEDIA_DIR } from './images'
import { seedDatabase } from './index'

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('El seed es solo para desarrollo (NODE_ENV=production)')
  }
  const url = process.env.DATABASE_ADMIN_URL
  if (!url) throw new Error('Falta DATABASE_ADMIN_URL')

  const handle = createDb(url, { max: 2 })
  try {
    const summary = await seedDatabase(handle.db, { demo: process.env.SEED_DEMO !== '0' })
    for (const t of summary.tenants) console.log(`[seed] tenant ${t.slug} (${t.id})`)
  } finally {
    await handle.close()
  }

  const storage = process.env.STORAGE_LOCAL_PATH
  if (storage) {
    const target = join(storage, SEED_MEDIA_DIR)
    mkdirSync(target, { recursive: true })
    cpSync(fileURLToPath(new URL('./assets', import.meta.url)), target, {
      recursive: true,
      filter: (src) => !src.endsWith('.md'),
    })
    console.log(`[seed] fotos de ejemplo copiadas a ${target}`)
  }
  console.log('[seed] listo (usuarios y contraseñas en src/db/seed/README.md)')
}

main().catch((err: unknown) => {
  const cause = err instanceof Error && err.cause instanceof Error ? ` <- ${err.cause.message}` : ''
  console.error(`[seed] error: ${err instanceof Error ? err.message.split('\n')[0] : err}${cause}`)
  process.exit(1)
})
