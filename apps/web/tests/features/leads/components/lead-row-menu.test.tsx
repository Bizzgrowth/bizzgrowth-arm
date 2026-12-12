import { type LeadListItem, leadListItemSchema, type UserRole } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LeadCard } from '../../../../src/features/leads/components/lead-card'
import { LeadTable } from '../../../../src/features/leads/components/lead-table'
import { teamQuery } from '../../../../src/features/properties/team'
import { bothMenus, renderWithRoutes } from '../../../support/row-menus'

/*
 * «⋯» y clic derecho en la lista de Leads: las MISMAS opciones por las dos vías y por
 * rol (paridad con la API: editar/estado/asesor/pausa = leads:write, eliminar = leads:delete).
 */

const ID = '0b8a8a4e-0000-4000-8000-000000000125'
const now = new Date().toISOString()

const lead = (over: Partial<LeadListItem> = {}): LeadListItem =>
  leadListItemSchema.parse({
    id: ID,
    tenantId: '0b8a8a4e-0000-4000-8000-0000000000f1',
    phone: '+573001234567',
    name: 'Camila Torres',
    email: null,
    status: 'interested',
    score: 55,
    preferences: {},
    assignedTo: null,
    source: 'advisor',
    tags: [],
    notes: null,
    lastContactAt: now,
    conversationSummary: null,
    createdAt: now,
    updatedAt: now,
    assignedUser: null,
    botPaused: false,
    hasCriticalEscalation: false,
    ...over,
  })

const PATHS = ['/leads/$id', '/leads/$id/edit']

const member = (id: string, fullName: string, role: 'admin' | 'agent' | 'read_only') => ({
  id,
  tenantId: '0b8a8a4e-0000-4000-8000-0000000000f1',
  email: `${id}@correo.co`,
  fullName,
  avatarUrl: null,
  avatarSourceUrl: null,
  avatarCrop: null,
  phone: null,
  role,
  isActive: true,
  status: 'active' as const,
  createdAt: now,
  updatedAt: now,
})
// El equipo ya está en caché (como tras abrir la app): sin pedirlo a la red.
const seedTeam = (qc: { setQueryData: (key: readonly unknown[], data: unknown) => void }) =>
  qc.setQueryData(teamQuery().queryKey, {
    items: [
      member('0b8a8a4e-0000-4000-8000-0000000000a1', 'Ana Gómez', 'admin'),
      member('0b8a8a4e-0000-4000-8000-0000000000a2', 'Luis Mora', 'agent'),
      member('0b8a8a4e-0000-4000-8000-0000000000a3', 'Solo Lectura', 'read_only'),
    ],
    total: 3,
    page: 1,
    pageSize: 100,
    totalPages: 1,
  })

const cardOf = () => screen.getByRole('article', { name: 'Camila Torres' })
const rowOf = () => {
  const row = screen.getByRole('link', { name: /Camila Torres/ }).closest('tr')
  if (!row) throw new Error('sin fila')
  return row as HTMLElement
}

async function card(role: UserRole, over: Partial<LeadListItem> = {}) {
  await renderWithRoutes(
    role,
    <LeadCard lead={lead(over)} canWrite={role !== 'read_only'} />,
    PATHS,
    seedTeam,
  )
  return bothMenus('Acciones de Camila Torres', cardOf)
}
async function table(role: UserRole, over: Partial<LeadListItem> = {}) {
  await renderWithRoutes(
    role,
    <LeadTable
      items={[lead(over)]}
      sort="lastContactAt"
      order="desc"
      onSort={() => {}}
      canWrite={role !== 'read_only'}
    />,
    PATHS,
    seedTeam,
  )
  return bothMenus('Acciones de Camila Torres', rowOf)
}

describe('Leads: mismas opciones en el «⋯» y el clic derecho', () => {
  it('administrador: todo, en tarjeta y en fila', async () => {
    const c = await card('admin')
    expect(c.dots).toEqual(c.context)
    expect(c.context.slice(0, 3)).toEqual([
      'Abrir en otra pestaña',
      'Editar',
      'Pausar al Empleado IA',
    ])
    expect(c.context.at(-1)).toBe('Eliminar')
    const t = await table('admin')
    expect(t.dots).toEqual(c.dots)
    expect(t.context).toEqual(c.context)
  })

  it('asesor: edita y cambia estado, pero no elimina', async () => {
    const { dots, context } = await card('agent')
    expect(context).toEqual(dots)
    expect(context).toContain('Editar')
    expect(context).toContain('Interesado')
    // Asignar asesor: «Sin asignar» y quienes pueden atender (el rol solo lectura no se asigna).
    expect(context).toContain('Sin asignar')
    expect(context).toContain('Luis Mora')
    expect(context).not.toContain('Solo Lectura')
    expect(context).not.toContain('Eliminar')
  })

  it('solo lectura: solo «Abrir en otra pestaña» (ni editar, ni estado, ni eliminar)', async () => {
    const { dots, context } = await card('read_only')
    expect(context).toEqual(['Abrir en otra pestaña'])
    expect(dots).toEqual(context)
  })

  it('un lead con el Empleado IA en pausa ofrece reanudarlo', async () => {
    const { context } = await card('admin', { botPaused: true })
    expect(context).toContain('Reanudar al Empleado IA')
    expect(context).not.toContain('Pausar al Empleado IA')
  })

  it('un contacto que aún no responde no tiene estado que cambiar', async () => {
    const { context } = await card('admin', { isContact: true })
    expect(context).not.toContain('Interesado')
    expect(context).toContain('Editar')
  })
})
