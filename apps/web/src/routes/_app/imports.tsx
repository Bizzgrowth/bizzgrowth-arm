import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { ImportsPage } from '@/features/imports/components/imports-page'
import { validateImportSearch } from '@/features/imports/search'

// Asistente de importación masiva. `?entity=properties|owners|leads&id=<importación>`.
export const Route = createFileRoute('/_app/imports')({
  validateSearch: validateImportSearch,
  staticData: { crumb: 'Importar' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'imports:manage'),
  head: () => ({ meta: [{ title: 'Importar datos · Bizzgrowth ARM' }] }),
  component: ImportsPage,
})
