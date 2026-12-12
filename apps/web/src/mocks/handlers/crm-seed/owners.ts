import type { AvailabilitySlotRow, Owner } from '@inmobiliaria/contracts'
import { DAY, iso, mockId, TENANT_ID } from './core'
// Solo por el orden de evaluación: el equipo toma sus ids (`mockId`) antes que los propietarios.
import './team'

// ---------------------------------------------------------------------------
// Propietarios
// ---------------------------------------------------------------------------

export interface OwnerRow extends Owner {
  availability: AvailabilitySlotRow[]
}

const slot = (dayOfWeek: number, startTime: string, endTime: string): AvailabilitySlotRow => ({
  id: mockId(),
  dayOfWeek,
  startTime,
  endTime,
  isActive: true,
})

const owner = (
  name: string,
  phone: string,
  email: string | null,
  extra: Partial<OwnerRow> = {},
): OwnerRow => ({
  id: mockId(),
  tenantId: TENANT_ID,
  name,
  phone,
  email,
  contactPhones: [],
  contactPreference: ['whatsapp'],
  availabilityNotes: null,
  requiresVisitApproval: false,
  createdAt: iso(-150 * DAY),
  updatedAt: iso(-10 * DAY),
  availability: [],
  ...extra,
})

export const owners: OwnerRow[] = [
  owner('Jorge Iván Londoño', '+573006541234', 'jorge.londono@ejemplo.com', {
    contactPhones: [{ label: 'Oficina', phone: '+576044445566' }],
    contactPreference: ['whatsapp', 'call'],
    requiresVisitApproval: true,
    availabilityNotes: 'Prefiere visitas en la tarde. Avisar con un día de anticipación.',
    availability: [slot(1, '14:00', '18:00'), slot(3, '14:00', '18:00'), slot(6, '09:00', '12:00')],
  }),
  owner('María Fernanda Ochoa', '+573128889900', 'mafe.ochoa@ejemplo.com', {
    contactPhones: [
      { label: 'Esposo', phone: '+573114443322' },
      { label: 'Casa', phone: '+576043214567' },
    ],
    contactPreference: ['whatsapp'],
  }),
  owner('Hernán Darío Restrepo', '+573014567812', null, {
    requiresVisitApproval: true,
    contactPreference: ['call'],
    availability: [slot(2, '08:00', '12:00'), slot(4, '08:00', '12:00'), slot(5, '15:00', '19:00')],
  }),
  owner('Constructora Altos del Valle S.A.S.', '+573165552020', 'ventas@altosdelvalle.co', {
    contactPhones: [{ label: 'Sala de ventas', phone: '+573165552021' }],
    contactPreference: ['email', 'whatsapp'],
  }),
  owner('Luz Marina Cardona', '+573207771122', 'luzma.cardona@ejemplo.com', {
    requiresVisitApproval: true,
    availability: [slot(0, '10:00', '13:00'), slot(6, '10:00', '16:00')],
    availabilityNotes: 'Solo fines de semana; entre semana trabaja fuera de la ciudad.',
  }),
  owner('Camilo Andrés Vélez', '+573046668844', null),
  owner('Patricia Gutiérrez', '+573182223344', 'patricia.gtz@yahoo.com', {
    contactPreference: ['whatsapp', 'email'],
  }),
  owner('Inversiones Bolívar Ltda.', '+576015554433', 'inmuebles@invbolivar.com.co', {
    contactPreference: ['email'],
  }),
]

export const ownerRef = (id: string | null) => {
  const o = owners.find((x) => x.id === id)
  return o ? { id: o.id, name: o.name, phone: o.phone } : null
}
