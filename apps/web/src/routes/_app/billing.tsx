import { createFileRoute, redirect } from '@tanstack/react-router'

// Facturación vive ahora en Configuración › Inmobiliaria › Facturación. Se conserva la URL
// antigua (enlaces guardados y retorno de Stripe: `/billing?checkout=…`) redirigiendo sin dejar
// entrada en el historial.
export const Route = createFileRoute('/_app/billing')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { tab: 'billing' }, replace: true })
  },
})
