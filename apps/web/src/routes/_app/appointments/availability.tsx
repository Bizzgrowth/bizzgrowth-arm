import { createFileRoute } from '@tanstack/react-router'
import { AvailabilityPage } from '@/features/agenda/components/availability-page'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : undefined)

export interface AvailabilitySearch {
  propertyId?: string
  advisor?: string
}

// Vista combinada «¿cuándo se pueden agendar visitas?» (`appointments:read`, todos los roles).
export const Route = createFileRoute('/_app/appointments/availability')({
  validateSearch: (s: Record<string, unknown>): AvailabilitySearch => ({
    propertyId: uuid(s.propertyId),
    advisor: uuid(s.advisor),
  }),
  staticData: { crumb: 'Disponibilidad', parent: '/appointments' },
  head: () => ({ meta: [{ title: 'Disponibilidad de visitas · Bizzgrowth ARM' }] }),
  component: AvailabilityPage,
})
