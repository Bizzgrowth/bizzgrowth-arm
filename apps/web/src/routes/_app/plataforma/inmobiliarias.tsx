import { createFileRoute } from '@tanstack/react-router'
import { TenantsPage } from '@/features/platform/components/tenants-page'
import { validateTenantSearch } from '@/features/platform/search'

export const Route = createFileRoute('/_app/plataforma/inmobiliarias')({
  staticData: { crumb: 'Inmobiliarias', section: 'Plataforma' },
  validateSearch: validateTenantSearch,
  head: () => ({ meta: [{ title: 'Inmobiliarias · Consola de plataforma' }] }),
  component: TenantsPage,
})
