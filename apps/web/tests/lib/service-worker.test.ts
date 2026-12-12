import { afterEach, describe, expect, it, vi } from 'vitest'
import { setupServiceWorker } from '../../src/lib/service-worker'

function fakeContainer(scripts: string[] = []) {
  const unregister = vi.fn(async () => true)
  const container = {
    register: vi.fn(async () => ({ update: vi.fn(async () => {}) })),
    getRegistrations: vi.fn(async () =>
      scripts.map((s) => ({ active: { scriptURL: `http://localhost${s}` }, unregister })),
    ),
  }
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true })
  return { container, unregister }
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('setupServiceWorker', () => {
  it('producción: registra /sw.js con alcance raíz y sin caché HTTP del script', async () => {
    const { container } = fakeContainer()
    setupServiceWorker(true)
    if (document.readyState !== 'complete') window.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(container.register).toHaveBeenCalledTimes(1))
    expect(container.register).toHaveBeenCalledWith('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    })
  })

  it('desarrollo: no registra y quita un /sw.js viejo, sin tocar el de MSW', async () => {
    const { container, unregister } = fakeContainer(['/sw.js', '/mockServiceWorker.js'])
    setupServiceWorker(false)
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledTimes(1))
    expect(container.register).not.toHaveBeenCalled()
  })
})
