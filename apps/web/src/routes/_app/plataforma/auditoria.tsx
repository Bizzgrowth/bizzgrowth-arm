import { createFileRoute } from '@tanstack/react-router'
import { AuditPage } from '@/features/platform/components/audit-page'
import { validateAuditSearch } from '@/features/platform/search'

export const Route = createFileRoute('/_app/plataforma/auditoria')({
  staticData: { crumb: 'Auditoría', section: 'Plataforma' },
  validateSearch: validateAuditSearch,
  head: () => ({ meta: [{ title: 'Auditoría · Consola de plataforma' }] }),
  component: AuditPage,
})
