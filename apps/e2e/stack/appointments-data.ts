/** Citas pasadas sin resultado que siembra el stack E2E (sin dependencias: lo importan los specs). */
export const PAST_OPEN_APPOINTMENTS = {
  tenantSlug: 'caribe-hogar',
  items: [
    { id: '0e2e5790-0000-4000-8000-000000000001', status: 'scheduled', daysAgo: 2 },
    { id: '0e2e5790-0000-4000-8000-000000000002', status: 'confirmed', daysAgo: 3 },
  ],
} as const
