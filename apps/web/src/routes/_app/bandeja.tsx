import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { InboxPage } from '@/features/inbox/components/inbox-page'
import { validateInboxSearch } from '@/features/inbox/search'

export const Route = createFileRoute('/_app/bandeja')({
  validateSearch: validateInboxSearch,
  staticData: { crumb: 'Bandeja' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'conversations:read'),
  head: () => ({ meta: [{ title: 'Bandeja · Bizzgrowth ARM' }] }),
  component: BandejaRoute,
})

function BandejaRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <InboxPage
      search={search}
      onSearchChange={(patch, opts) =>
        void navigate({
          search: (prev) => validateInboxSearch({ ...prev, ...patch }),
          // Abrir/cerrar una conversación es navegación (atrás vuelve a la lista en el móvil);
          // También un chat del copiloto. Corregir `?c=` (conversación anterior) reemplaza.
          replace: opts?.replace ?? (!('c' in patch) && !('cp' in patch)),
          resetScroll: false,
        })
      }
    />
  )
}
