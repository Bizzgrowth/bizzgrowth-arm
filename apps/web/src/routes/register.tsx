import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * Sin registro público: las inmobiliarias envían una solicitud y la plataforma crea
 * la cuenta. Enlaces viejos a `/register` llegan a esa solicitud.
 */
export const Route = createFileRoute('/register')({
  beforeLoad: () => {
    throw redirect({ to: '/publica-con-nosotros', replace: true, statusCode: 301 })
  },
})
