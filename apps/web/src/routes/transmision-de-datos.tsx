import { createFileRoute } from '@tanstack/react-router'
import { TRANSMISSION_DESCRIPTION, TRANSMISSION_TITLE } from '@/features/public/legal-seo'
import { TransmissionPage } from '@/features/public/transmission-page'

/** `/transmision-de-datos`: contrato plataforma ↔ inmobiliarias (pre-renderizado). */
export const Route = createFileRoute('/transmision-de-datos')({
  head: () => ({
    meta: [
      { title: TRANSMISSION_TITLE },
      { name: 'description', content: TRANSMISSION_DESCRIPTION },
    ],
  }),
  component: TransmissionPage,
})
