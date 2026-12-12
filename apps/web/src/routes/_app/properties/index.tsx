import { createFileRoute } from '@tanstack/react-router'
import { PropertiesPage } from '@/features/properties/components/properties-page'
import { validatePropertySearch } from '@/features/properties/search'

export const Route = createFileRoute('/_app/properties/')({
  // Filtros, orden, página y vista viven en la URL (compartibles y con atrás/adelante).
  validateSearch: validatePropertySearch,
  staticData: { crumb: 'Propiedades' },
  head: () => ({ meta: [{ title: 'Propiedades · Bizzgrowth ARM' }] }),
  component: PropertiesPage,
})
