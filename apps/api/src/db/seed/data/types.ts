import type {
  OPERATION_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  UserRole,
} from '@inmobiliaria/contracts'

// Tipos de los datos ficticios del seed y el ayudante que arma los 3 usuarios de cada tenant.

export interface SeedUser {
  key: string
  role: UserRole
  fullName: string
  email: string
  phone: string
}

export interface SeedOwner {
  key: string
  name: string
  phone: string
  email: string
  requiresVisitApproval: boolean
  extraPhones: { label: string; phone: string }[]
}

export interface SeedProperty {
  title: string
  description: string
  propertyType: (typeof PROPERTY_TYPES)[number]
  operationType: (typeof OPERATION_TYPES)[number]
  status: (typeof PROPERTY_STATUSES)[number]
  /** Precio de venta, o canon mensual si es arriendo. */
  price: number
  adminFee: number | null
  zone: string
  address: string
  bedrooms: number
  bathrooms: number
  parking: number
  area: number
  stratum: number | null
  featured: boolean
  ownerIndex: number
  amenities: string[]
}

export interface SeedTenant {
  key: string
  name: string
  slug: string
  city: string
  state: string
  phonePrefix: string
  users: SeedUser[]
  owners: SeedOwner[]
  properties: SeedProperty[]
}

export function users(
  domain: string,
  people: [string, string, string],
  prefix: string,
): SeedUser[] {
  return [
    {
      key: 'admin',
      role: 'admin',
      fullName: people[0],
      email: `admin@${domain}`,
      phone: `${prefix}1001001`,
    },
    {
      key: 'agent',
      role: 'agent',
      fullName: people[1],
      email: `agente@${domain}`,
      phone: `${prefix}1001002`,
    },
    {
      key: 'read_only',
      role: 'read_only',
      fullName: people[2],
      email: `consulta@${domain}`,
      phone: `${prefix}1001003`,
    },
  ]
}
