import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Las pantallas cargan chunks diferidos (pestañas, rutas): con la máquina cargada 1 s no siempre
// alcanza y las pruebas fallaban al azar (p. ej. ?tab=whatsapp en la GATE).
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})
