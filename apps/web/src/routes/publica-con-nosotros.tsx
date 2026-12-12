import { createFileRoute } from '@tanstack/react-router'
import { PartnerPage } from '@/features/portal/partner-page'
import { PARTNER_DESCRIPTION, PARTNER_TITLE } from '@/features/portal/seo'

/**
 * `/publica-con-nosotros`: inmobiliarias que quieren publicar en el portal. Solicitud
 * sin cuenta ni contraseña (la plataforma la revisa y crea la cuenta). Sin precios ni planes.
 * `/inmobiliarias` y `/register` redirigen aquí (301 en Caddy; en la SPA, `redirect`).
 */
export const Route = createFileRoute('/publica-con-nosotros')({
  head: () => ({
    meta: [{ title: PARTNER_TITLE }, { name: 'description', content: PARTNER_DESCRIPTION }],
  }),
  component: PartnerPage,
})
