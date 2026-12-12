import { createFileRoute } from '@tanstack/react-router'
import { ModerationPage } from '@/features/platform/components/moderation-page'
import { validateModerationSearch } from '@/features/platform/search'

export const Route = createFileRoute('/_app/plataforma/moderacion')({
  staticData: { crumb: 'Moderación', section: 'Plataforma' },
  validateSearch: validateModerationSearch,
  head: () => ({ meta: [{ title: 'Moderación · Consola de plataforma' }] }),
  component: ModerationPage,
})
