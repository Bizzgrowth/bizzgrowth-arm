import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HealthStatus } from '../../../src/features/health/health-status'

const wrap = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <HealthStatus />
    </QueryClientProvider>,
  )

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('HealthStatus', () => {
  it('muestra la API operativa cuando /health responde ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          success: true,
          data: {
            status: 'ok',
            service: 'api',
            version: '2.0.0',
            uptimeSeconds: 3,
            checks: { db: 'ok' },
          },
        }),
      ),
    )
    wrap()
    expect(await screen.findByText(/API operativa/)).toBeTruthy()
  })

  it('muestra error cuando la API falla', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ success: false, error: { code: 'X', message: 'no' } }, { status: 500 }),
      ),
    )
    wrap()
    expect(await screen.findByText('API no disponible')).toBeTruthy()
  })
})
