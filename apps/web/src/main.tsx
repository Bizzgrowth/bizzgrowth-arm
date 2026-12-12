import { isIndexablePath } from '@inmobiliaria/contracts/seo'
import { createRoot } from 'react-dom/client'
import { AppRoot } from './app-root'
import { onUnauthorized } from './lib/api-client'
import { queryClient } from './lib/query-client'
import { queryKeys } from './lib/query-keys'
import { setupServiceWorker } from './lib/service-worker'
import { createAppRouter, prefetchDeferredShell } from './router'
import './styles/index.css'

declare global {
  // Configuración global de Zod 4 (`z.config()` escribe en este mismo objeto).
  var __zod_globalConfig: { jitless?: boolean } | undefined
}
// Zod sin JIT: no compila validadores con `new Function` ni hace la sonda `eval` que la CSP
// (`script-src 'self'`) registra como violación. Se escribe el objeto global en vez de llamar a
// `z.config({ jitless: true })` para no meter Zod en el bundle inicial (se carga diferido y
// reutiliza este objeto si ya existe; ver zod/v4/core/core.js).
globalThis.__zod_globalConfig = Object.assign(globalThis.__zod_globalConfig ?? {}, {
  jitless: true,
})

const router = createAppRouter(queryClient)
// Las páginas públicas (portal, catálogo, legales) no descargan nada del panel; el error de
// ruta llega solo si hace falta (con respaldo sin red).
if (!isIndexablePath(window.location.pathname)) prefetchDeferredShell()

// Service Worker propio (solo producción): shell, assets y multimedia pública en caché.
setupServiceWorker()

// 401 en cualquier llamada → sesión nula; el layout autenticado re-ejecuta su guarda.
onUnauthorized(() => queryClient.setQueryData(queryKeys.session, null))

async function enableMocks() {
  // Condición literal para que el build de producción elimine MSW por completo.
  if (!import.meta.env.DEV || import.meta.env.VITE_USE_MOCKS !== 'true') return
  const { startMockWorker } = await import('./mocks/browser')
  await startMockWorker()
}

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('No se encontró el elemento #root')
const root = rootEl

/*
 * La SPA del panel siempre pinta desde cero: las páginas públicas pre-renderizadas tienen su
 * propia entrada (`public-app/main.tsx`) y nunca arrancan este archivo. Si `index.html`
 * llega a servir una ruta pública (respaldo de Caddy cuando la API no responde), el router la
 * pinta igual con sus rutas públicas.
 */
async function start() {
  await enableMocks()
  root.replaceChildren()
  createRoot(root).render(<AppRoot router={router} queryClient={queryClient} />)
}

void start()
