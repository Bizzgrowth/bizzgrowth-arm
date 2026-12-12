import type { UserRole } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AccountPage } from '@/features/account/account-page'
import { type AccountTab, parseAccountSearch } from '@/features/account/account-tabs'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { stubApi } from '../settings/test-helpers'

/*
 * Mi cuenta (fuera de Configuración): Perfil, Seguridad y Preferencias, para todos los
 * roles. La regla «lo del equipo en Configuración, lo tuyo aquí» se ve en la cabecera.
 */

function renderAt(tab: AccountTab, role: UserRole = 'admin') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return renderWithRouter(<AccountPage tab={tab} onTabChange={() => {}} />, { queryClient })
}

describe('parseAccountSearch', () => {
  it('acepta sus pestañas y cae en Perfil con cualquier otro valor', () => {
    expect(parseAccountSearch({ tab: 'security' })).toEqual({ tab: 'security' })
    expect(parseAccountSearch({ tab: 'Preferences' })).toEqual({ tab: 'preferences' })
    for (const v of ['general', 'perfil', 'nope', undefined]) {
      expect(parseAccountSearch({ tab: v })).toEqual({ tab: 'profile' })
    }
  })
})

describe('AccountPage', () => {
  it.each(['admin', 'agent', 'read_only'] as const)(
    '%s: Perfil, Seguridad y Preferencias',
    async (role) => {
      stubApi({})
      await renderAt('preferences', role)
      expect(await screen.findByText('Apariencia')).toBeTruthy()
      const names = within(screen.getByRole('tablist', { name: 'Mi cuenta' }))
        .getAllByRole('tab')
        .map((t) => t.textContent?.trim())
      expect(names).toEqual(['Perfil', 'Seguridad', 'Preferencias'])
    },
  )

  it('la cabecera enlaza a Configuración solo si el rol la ve', async () => {
    stubApi({})
    const admin = await renderAt('preferences', 'admin')
    expect((await screen.findByRole('link', { name: 'Configuración' })).getAttribute('href')).toBe(
      '/settings?tab=general',
    )
    admin.unmount()
    await renderAt('preferences', 'read_only')
    expect(await screen.findByText(/Solo te afecta a ti/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Configuración' })).toBeNull()
  })
})
