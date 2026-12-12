import { defineConfig } from 'tsdown'

// Servicio de multimedia (`dist/media/media-worker.mjs`, imagen `media`): bundle AUTOCONTENIDO
// (todas las dependencias incrustadas) para que su imagen solo lleve Node + ffmpeg + libvips,
// sin los node_modules de la API (Better Auth, Stripe, Notion… que el servicio no usa).
export default defineConfig({
  entry: {
    'media-worker': 'src/media-worker/index.ts',
    // `node dist/media-backfill.mjs --wait`: encola el relleno de versiones livianas.
    'media-backfill': 'src/media-worker/backfill-cli.ts',
    // `node dist/media-moderation.mjs <carpeta>`: valida el clasificador con fotos reales.
    'media-moderation': 'src/media-worker/moderation-cli.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outDir: 'dist/media',
  clean: true,
  sourcemap: true,
  deps: { alwaysBundle: [/./] },
})
