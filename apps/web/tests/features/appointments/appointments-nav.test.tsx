import type { UserRole } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppointmentsNav } from '@/features/appointments/components/appointments-nav'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/*
 * Citas absorbe la Agenda de visitas (antes Configuración › Agenda de visitas): navegación
 * Citas · Disponibilidad · Agenda de visitas. La agenda pide `settings:read`, como antes: solo
 * lectura no la ve (y su ruta le da el 404 genérico: ver auth/guards.test.tsx).
 */

async function links(role: UserRole) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  await renderWithRouter(<AppointmentsNav />, { queryClient })
  const nav = await screen.findByRole('navigation', { name: 'Secciones de Citas' })
  return within(nav)
    .getAllByRole('link')
    .map((l) => [l.textContent?.trim(), l.getAttribute('href')])
}

describe('AppointmentsNav', () => {
  it.each(['admin', 'agent'] as const)(
    '%s: Citas, Disponibilidad y Agenda de visitas',
    async (role) => {
      expect(await links(role)).toEqual([
        ['Citas', '/appointments'],
        ['Disponibilidad', '/appointments/availability'],
        ['Agenda de visitas', '/appointments/agenda'],
      ])
    },
  )

  it('solo lectura: sin Agenda de visitas', async () => {
    expect(await links('read_only')).toEqual([
      ['Citas', '/appointments'],
      ['Disponibilidad', '/appointments/availability'],
    ])
  })
})
