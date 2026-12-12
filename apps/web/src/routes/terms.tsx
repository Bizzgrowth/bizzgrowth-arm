import { createFileRoute } from '@tanstack/react-router'
import { TERMS_DESCRIPTION, TERMS_TITLE } from '@/features/public/legal-seo'
import { TermsPage } from '@/features/public/terms-page'

/** `/terms`: el contenido vive en features/public/terms-page.tsx (lo pre-renderiza la entrada pública). */
export const Route = createFileRoute('/terms')({
  head: () => ({
    meta: [{ title: TERMS_TITLE }, { name: 'description', content: TERMS_DESCRIPTION }],
  }),
  component: TermsPage,
})
