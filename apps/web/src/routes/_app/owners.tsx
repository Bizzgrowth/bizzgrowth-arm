import { createFileRoute } from '@tanstack/react-router'
import { OwnersPage } from '@/features/owners/components/owners-page'
import { validateOwnerSearch } from '@/features/owners/search'

export const Route = createFileRoute('/_app/owners')({
  validateSearch: validateOwnerSearch,
  staticData: { crumb: 'Propietarios' },
  head: () => ({ meta: [{ title: 'Propietarios · Bizzgrowth ARM' }] }),
  component: OwnersPage,
})
