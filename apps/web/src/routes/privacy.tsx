import { createFileRoute } from '@tanstack/react-router'
import { PRIVACY_DESCRIPTION, PRIVACY_TITLE } from '@/features/public/legal-seo'
import { PrivacyPage } from '@/features/public/privacy-page'

/** `/privacy`: el contenido vive en features/public/privacy-page.tsx (lo pre-renderiza la entrada pública). */
export const Route = createFileRoute('/privacy')({
  head: () => ({
    meta: [{ title: PRIVACY_TITLE }, { name: 'description', content: PRIVACY_DESCRIPTION }],
  }),
  component: PrivacyPage,
})
