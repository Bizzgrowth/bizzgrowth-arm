import type { UserRole } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ContactMissingBanner } from '@/features/settings/contact-missing-banner'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

async function renderBanner(role: UserRole, contactMissing: boolean | undefined) {
  const queryClient = createTestQueryClient()
  const session = makeSession(role)
  queryClient.setQueryData(queryKeys.session, {
    ...session,
    tenant: { ...session.tenant, contactMissing },
  })
  await renderWithRouter(<ContactMissingBanner />, { queryClient })
}

describe('aviso de contacto faltante', () => {
  it('administrador sin número: avisa que no sale en el portal y enlaza a Configuración', async () => {
    await renderBanner('admin', true)
    expect(await screen.findByText(/no se muestra en el portal/)).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Completar ahora' })
    expect(link.getAttribute('href')).toContain('/settings')
    expect(link.getAttribute('href')).toContain('tab=general')
  })

  it('con número no hay aviso', async () => {
    await renderBanner('admin', undefined)
    expect(screen.queryByText(/no se muestra en el portal/)).toBeNull()
  })

  it('quien no puede editar la configuración no lo ve', async () => {
    await renderBanner('agent', true)
    expect(screen.queryByText(/no se muestra en el portal/)).toBeNull()
  })
})
