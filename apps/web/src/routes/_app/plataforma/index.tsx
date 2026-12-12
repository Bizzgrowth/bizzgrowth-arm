import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_app/plataforma/')({
  beforeLoad: () => {
    throw redirect({ to: '/plataforma/solicitudes', replace: true })
  },
})
