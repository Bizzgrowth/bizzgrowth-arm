import { setupWorker } from 'msw/browser'
import { handlers } from './handlers'
import { installMockEventSource } from './handlers/assistant-activity'
import { applyLargeVolume } from './volume'

/** Arranca el Service Worker de MSW (lo sirve el plugin `msw/vite` en dev). */
export async function startMockWorker() {
  // Miles de registros con `?mockVolume=large`.
  const large = applyLargeVolume()
  const worker = setupWorker(...handlers)
  await worker.start({ onUnhandledFrame: 'bypass', quiet: true })
  // Tiempo real en memoria (`/v1/events`): «pensando…», «escribiendo…» y el chat de prueba.
  installMockEventSource()
  console.info(
    '%c[mocks]%c MSW activo — usuarios demo: admin@demo.co · agente@demo.co · lectura@demo.co (Demo1234)',
    'color:#2f5bd3;font-weight:bold',
    'color:inherit',
  )
  if (large) console.info('[mocks] volumen grande activo')
}
