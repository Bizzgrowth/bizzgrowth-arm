import { createFileRoute, redirect } from '@tanstack/react-router'

/** Antigua landing de planes (retirada): redirige a la solicitud para inmobiliarias. */
export const Route = createFileRoute('/inmobiliarias')({
  beforeLoad: () => {
    throw redirect({ to: '/publica-con-nosotros', replace: true, statusCode: 301 })
  },
})
