import { type OwnerListItem, ownerListItemSchema, type UserRole } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { OwnerCard, OwnerTable } from '../../../../src/features/owners/components/owner-list'
import { bothMenus, renderWithRoutes } from '../../../support/row-menus'

/*
 * «⋯» y clic derecho en la lista de Propietarios: mismas opciones por las dos vías y por
 * rol (editar y eliminar = owners:write; solo lectura ve el teléfono enmascarado: sin llamar).
 */

const now = new Date().toISOString()
const owner = (over: Partial<OwnerListItem> = {}): OwnerListItem =>
  ownerListItemSchema.parse({
    id: '0b8a8a4e-0000-4000-8000-000000000126',
    tenantId: '0b8a8a4e-0000-4000-8000-0000000000f1',
    name: 'Ricardo Peña',
    phone: '+573105556677',
    email: 'ricardo@correo.co',
    contactPhones: [],
    contactPreference: ['whatsapp'],
    availabilityNotes: null,
    requiresVisitApproval: false,
    createdAt: now,
    updatedAt: now,
    propertyCount: 2,
    ...over,
  })

const noop = () => {}
const cardOf = () => screen.getByRole('article', { name: 'Ricardo Peña' })
const rowOf = () => {
  const row = screen.getByRole('button', { name: 'Ver ficha de Ricardo Peña' }).closest('tr')
  if (!row) throw new Error('sin fila')
  return row as HTMLElement
}

async function card(role: UserRole, over: Partial<OwnerListItem> = {}) {
  await renderWithRoutes(role, <OwnerCard owner={owner(over)} onOpen={noop} onEdit={noop} />)
  return bothMenus('Acciones de Ricardo Peña', cardOf)
}
async function table(role: UserRole) {
  await renderWithRoutes(role, <OwnerTable owners={[owner()]} onOpen={noop} onEdit={noop} />)
  return bothMenus('Acciones de Ricardo Peña', rowOf)
}

describe('Propietarios: mismas opciones en el «⋯» y el clic derecho', () => {
  it('administrador y asesor: ficha, contactar, editar y eliminar', async () => {
    for (const role of ['admin', 'agent'] as const) {
      const c = await card(role)
      expect(c.dots).toEqual(c.context)
      expect(c.context).toEqual([
        'Ver ficha',
        'Llamar',
        'Escribir por WhatsApp',
        'Editar',
        'Eliminar',
      ])
      const t = await table(role)
      expect(t.dots).toEqual(c.dots)
      expect(t.context).toEqual(c.context)
    }
  })

  it('solo lectura: ve la ficha; con el teléfono enmascarado no hay llamar ni editar', async () => {
    const { dots, context } = await card('read_only', { phone: '+57••••••77' })
    expect(context).toEqual(['Ver ficha'])
    expect(dots).toEqual(context)
  })
})
