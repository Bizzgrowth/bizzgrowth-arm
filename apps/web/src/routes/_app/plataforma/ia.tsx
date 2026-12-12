import { createFileRoute } from '@tanstack/react-router'
import { AiPage } from '@/features/platform/ai/ai-page'

export const Route = createFileRoute('/_app/plataforma/ia')({
  staticData: { crumb: 'IA', section: 'Plataforma' },
  head: () => ({ meta: [{ title: 'IA · Consola de plataforma' }] }),
  component: AiPage,
})
