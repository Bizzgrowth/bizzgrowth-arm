import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import INIT_SCRIPT from '../../public/theme-init.js?raw'

/*
 * Tema del panel y del sitio público: sin elección guardada es SIEMPRE claro (igual en todos los
 * equipos, decisión del usuario); solo la elección manual «Oscuro» o «Sistema» lo
 * cambia. Lo mismo en el script previo al primer pintado (public/theme-init.js) y en el módulo de
 * React (src/lib/theme.ts).
 */

const KEY = 'inmo-theme'

function systemPrefers(dark: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('dark') ? dark : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

const html = () => document.documentElement

/** Ejecuta public/theme-init.js como lo hace el navegador antes del primer pintado. */
function runInitScript() {
  new Function(INIT_SCRIPT)()
}

async function loadTheme() {
  vi.resetModules()
  return import('../../src/lib/theme')
}

beforeEach(() => {
  localStorage.clear()
  html().classList.remove('dark')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('theme-init.js (antes del primer pintado)', () => {
  it('sin elección guardada es claro aunque el sistema esté en oscuro', () => {
    systemPrefers(true)
    runInitScript()
    expect(html().classList.contains('dark')).toBe(false)
  })

  it('la elección manual manda sobre el sistema', () => {
    systemPrefers(true)
    localStorage.setItem(KEY, 'light')
    runInitScript()
    expect(html().classList.contains('dark')).toBe(false)

    systemPrefers(false)
    localStorage.setItem(KEY, 'dark')
    runInitScript()
    expect(html().classList.contains('dark')).toBe(true)
  })

  it('solo "system" elegido a mano sigue al sistema; valores desconocidos son claro', () => {
    systemPrefers(true)
    localStorage.setItem(KEY, 'system')
    runInitScript()
    expect(html().classList.contains('dark')).toBe(true)

    html().classList.remove('dark')
    localStorage.setItem(KEY, 'otro')
    runInitScript()
    expect(html().classList.contains('dark')).toBe(false)
  })
})

describe('lib/theme', () => {
  it('"system" (elegido a mano) se resuelve con el sistema', async () => {
    systemPrefers(true)
    const { resolveTheme } = await loadTheme()
    expect(resolveTheme('system')).toBe('dark')
    systemPrefers(false)
    expect(resolveTheme('system')).toBe('light')
  })

  it('useTheme parte de "light" sin elección (aunque el sistema esté en oscuro) y de la elección guardada si la hay', async () => {
    systemPrefers(true)
    let mod = await loadTheme()
    let hook = renderHook(() => mod.useTheme())
    expect(hook.result.current.theme).toBe('light')
    expect(hook.result.current.resolvedTheme).toBe('light')
    hook.unmount()

    localStorage.setItem(KEY, 'dark')
    mod = await loadTheme()
    hook = renderHook(() => mod.useTheme())
    expect(hook.result.current.theme).toBe('dark')
    expect(hook.result.current.resolvedTheme).toBe('dark')
    hook.unmount()
  })

  it('setTheme guarda la elección y aplica la clase (la manual manda)', async () => {
    systemPrefers(true)
    const { setTheme } = await loadTheme()
    setTheme('light')
    expect(localStorage.getItem(KEY)).toBe('light')
    expect(html().classList.contains('dark')).toBe(false)
    setTheme('system')
    expect(localStorage.getItem(KEY)).toBe('system')
    expect(html().classList.contains('dark')).toBe(true)
  })
})
