import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { msw } from 'msw/vite'
import type { Connect, Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
// Import relativo (se empaqueta con la config): misma fuente que la API y la SPA.
import { isIndexablePath, ROBOTS_NOINDEX } from '../../packages/contracts/src/seo'
import { bundleBudget } from './build-plugins/bundle-budget'
import { assetsInlineLimit, CSS_TARGET } from './build-plugins/css-options'
import { fontPreload, precompress, SW_ENTRY, serviceWorker } from './build-plugins/delivery'
import { prerender, prerenderPreview } from './build-plugins/prerender'
import { PUBLIC_ENTRY, publicShell } from './build-plugins/public-shell'

// En Docker el destino del proxy es http://api:4100 (VITE_API_PROXY_TARGET).
const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:4100'
// Teselas y glifos del mapa propio (servicio `tiles` del perfil `mapa`; fuera de Docker,
// http://localhost:5182). Ver docs/arquitectura/MAPA-PROPIO.md.
const tilesTarget = process.env.VITE_TILES_PROXY_TARGET || 'http://tiles:8080'

/**
 * Paridad con Caddy en desarrollo Y en `vite preview` (el stack E2E sirve la web con
 * preview y comprueba el `noindex` de `/guardados`): `X-Robots-Tag: noindex, nofollow` en las
 * páginas que no son públicas e indexables y las cabeceras de seguridad que no rompen HMR (la
 * CSP estricta solo va en producción: el preámbulo de React Refresh de Vite es un script en línea).
 */
function devSecurityHeaders(): Plugin {
  const headers: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    const asset =
      /\.[a-z0-9]+$/i.test(path) || path.startsWith('/@') || path.startsWith('/node_modules/')
    if (!asset && !path.startsWith('/api/') && !isIndexablePath(path)) {
      res.setHeader('X-Robots-Tag', ROBOTS_NOINDEX)
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    next()
  }
  return {
    name: 'inmo-dev-security-headers',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(headers)
    },
    // Antes que `prerenderPreview` (que reescribe `/guardados` a `/guardados.html`).
    configurePreviewServer(server) {
      server.middlewares.use(headers)
    },
  }
}

/** robots.txt, sitemap.xml y llms.txt los genera la API (`/seo/*`), igual que en Caddy. */
const seoFile = (file: string) => ({
  target: apiTarget,
  changeOrigin: true,
  rewrite: () => `/seo/${file}`,
})

export default defineConfig({
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    // Sirve mockServiceWorker.js solo en desarrollo (los mocks se activan con VITE_USE_MOCKS=true).
    { ...msw({ mode: 'worker-only' }), apply: 'serve' },
    devSecurityHeaders(),
    // Producción: Service Worker (/sw.js), precarga de fuentes y .br/.gz precomprimidos.
    serviceWorker(),
    fontPreload(),
    // El build falla si el arranque (panel o entrada pública) supera su presupuesto.
    bundleBudget(),
    // Public.html = entrada pública (islas, sin el router del panel).
    publicShell(),
    // Páginas públicas como HTML estático con islas (public-app/main.tsx las hidrata) y
    // esqueletos de catálogo/ficha para la API; `vite preview` las sirve igual que Caddy.
    prerender({
      entry: 'src/prerender.tsx',
      plugins: () => [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react()],
    }),
    prerenderPreview(),
    precompress(),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: '0.0.0.0',
    port: 5180,
    strictPort: true,
    // La API sirve en la raíz (/health, ...); el prefijo /api lo quita el proxy (igual que Caddy).
    // Subidas reanudables de video (partes de 16 MB por redes lentas) y video con Range: sin
    // límite de cuerpo (el proxy transmite en streaming) y tiempos amplios, igual que Caddy.
    proxy: {
      '/robots.txt': seoFile('robots.txt'),
      '/sitemap.xml': seoFile('sitemap.xml'),
      '/llms.txt': seoFile('llms.txt'),
      '/.well-known/security.txt': seoFile('security.txt'),
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
        timeout: 30 * 60_000,
        proxyTimeout: 30 * 60_000,
      },
      // Mapa propio: teselas (/tiles/v) y glifos (/tiles/fonts) por el mismo Caddyfile de producción.
      '/tiles': { target: tilesTarget, changeOrigin: true },
      // Archivos subidos (imágenes/videos) servidos por la API, igual que Caddy en producción.
      '/media': {
        target: apiTarget,
        changeOrigin: true,
        timeout: 30 * 60_000,
        proxyTimeout: 30 * 60_000,
      },
    },
    watch: { usePolling: process.env.CHOKIDAR_USEPOLLING === 'true' },
    // Transforma por adelantado las páginas y features: el primer clic en un módulo en dev no
    // espera a que Vite compile sus archivos.
    warmup: { clientFiles: ['./src/routes/**/*.tsx', './src/features/**/*.{ts,tsx}'] },
  },
  // Pre-empaqueta TODAS las dependencias al arrancar el dev server. Sin esto Vite las descubre al
  // navegar y RECARGA la página completa ("optimized dependencies changed"), perdiendo clics.
  optimizeDeps: {
    include: [
      '@dnd-kit/core',
      '@dnd-kit/sortable',
      '@dnd-kit/utilities',
      '@hookform/resolvers/zod',
      '@tanstack/react-query',
      '@tanstack/react-router',
      '@tanstack/react-virtual',
      'better-auth/react',
      'class-variance-authority',
      // Diferido en el reproductor (solo al pulsar reproducir un video HLS).
      'hls.js/light',
      'clsx',
      'lenis',
      'lucide-react',
      'maplibre-gl',
      'motion/react',
      'radix-ui',
      'react',
      'react-dom',
      'react-dom/client',
      'react-hook-form',
      'recharts',
      'sonner',
      'tailwind-merge',
      'vaul',
      'zod',
    ],
  },
  build: {
    target: 'es2023',
    // CSS con el mínimo de Tailwind 4 y fuentes nunca en base64 (build-plugins/css-options.ts).
    cssTarget: CSS_TARGET,
    assetsInlineLimit,
    sourcemap: false,
    rolldownOptions: {
      // Segunda entrada: el Service Worker, emitido como /sw.js (fuera de /assets: su alcance
      // es todo el sitio y su nombre no puede cambiar entre despliegues).
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        // Tercera entrada: la de las páginas públicas (`public.html`, build-plugins/public-shell.ts).
        [PUBLIC_ENTRY]: fileURLToPath(new URL('./src/public-app/main.tsx', import.meta.url)),
        [SW_ENTRY]: fileURLToPath(new URL('./src/sw/service-worker.ts', import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === SW_ENTRY ? 'sw.js' : 'assets/[name]-[hash].js'),
        // Se agrupan las dependencias que siempre se cargan al inicio (caché estable entre
        // despliegues). El resto se reparte por ruta para no inflar el chunk inicial. Los iconos
        // NO se agrupan: un grupo único los arrastraba todos al arranque (cada icono nuevo de
        // cualquier página sumaba al presupuesto inicial); así cada ruta trae solo los suyos.
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20,
            },
            // Query aparte del router: la entrada pública usa Query pero NO el router (en un
            // solo grupo cada página pública cargaba ~25 KB gzip del router).
            {
              name: 'tanstack-query',
              test: /node_modules[\\/]@tanstack[\\/](query-core|react-query)[\\/]/,
              priority: 11,
            },
            // El virtualizador NO va en este grupo: solo lo usan algunas rutas (conversación,
            // monitor, listado largo del portal) y el grupo `tanstack` se carga al arrancar.
            {
              name: 'tanstack',
              test: /node_modules[\\/]@tanstack[\\/](?!react-virtual[\\/]|virtual-core[\\/])/,
              priority: 10,
            },
            {
              name: 'contracts-core',
              test: /packages[\\/]contracts[\\/]src[\\/](permissions|enums)\.ts$/,
              priority: 30,
            },
            // Lo que la entrada pública necesita de contracts (sin la matriz de permisos).
            {
              name: 'contracts-lite',
              test: /packages[\\/]contracts[\\/]src[\\/](seo|guards|site)\.ts$/,
              priority: 30,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'happy-dom',
    // Hilos en vez de procesos (arranque y memoria menores; cada archivo sigue aislado) y
    // tope por defecto de 2 trabajadores (regla del proyecto para la máquina del usuario).
    pool: 'threads',
    maxWorkers: 2,
    include: ['tests/**/*.test.{ts,tsx}'],
    // Las pruebas con el árbol de rutas real cargan chunks diferidos (landing, error de ruta)
    // DENTRO del test (ya no van en el arranque): la primera transformación de esos
    // módulos supera los 5 s por defecto con la máquina cargada.
    testTimeout: 15_000,
    setupFiles: ['tests/support/setup.ts'],
    // Las pruebas no dependen del .env de cada máquina (p. ej. el mapa de respaldo en desarrollo).
    env: { VITE_MAP_TILES_URL: '', VITE_MAP_GLYPHS_URL: '' },
    css: false,
  },
})
