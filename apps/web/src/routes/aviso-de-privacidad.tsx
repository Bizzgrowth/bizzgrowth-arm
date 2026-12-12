import { createFileRoute } from '@tanstack/react-router'
import { NOTICE_DESCRIPTION, NOTICE_TITLE } from '@/features/public/legal-seo'
import { NoticePage } from '@/features/public/notice-page'

/** `/aviso-de-privacidad`: el contenido vive en features/public/notice-page.tsx (pre-renderizado). */
export const Route = createFileRoute('/aviso-de-privacidad')({
  head: () => ({
    meta: [{ title: NOTICE_TITLE }, { name: 'description', content: NOTICE_DESCRIPTION }],
  }),
  component: NoticePage,
})
