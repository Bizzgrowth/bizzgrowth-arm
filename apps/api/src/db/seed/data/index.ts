/**
 * Datos ficticios de desarrollo (mercado colombiano, precios en COP).
 * Las contraseñas están documentadas en ./README.md (solo desarrollo).
 */
import type { UserRole } from '@inmobiliaria/contracts'
import { ANDINA } from './andina'
import { CARIBE } from './caribe'
import type { SeedTenant } from './types'

export type { SeedOwner, SeedProperty, SeedTenant, SeedUser } from './types'

export const SEED_PASSWORDS: Record<UserRole, string> = {
  admin: 'Admin123!Dev',
  agent: 'Agente123!Dev',
  read_only: 'Lectura123!Dev',
}

export const SEED_TENANTS: SeedTenant[] = [ANDINA, CARIBE]
