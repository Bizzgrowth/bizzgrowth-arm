import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts/seo'
import { createFileRoute } from '@tanstack/react-router'
import { requirePlatformAdmin } from '@/features/platform/guard'
import { PlatformSection } from '@/features/platform/platform-layout'

/**
 * `/plataforma`: consola de PLATAFORMA DENTRO del panel (mismo menú lateral y
 * cabecera que los demás módulos; solo cambia el contenido). Las URLs no cambian. Solo
 * superadministradores con 2FA; para cualquier otra cuenta es la misma 404 de una ruta
 * inexistente. Nunca indexable.
 */
export const Route = createFileRoute('/_app/plataforma')({
  beforeLoad: requirePlatformAdmin,
  head: () => ({
    meta: [
      { title: 'Consola de plataforma · Bizzgrowth ARM' },
      { name: 'robots', content: ROBOTS_NOINDEX },
    ],
  }),
  component: PlatformSection,
})
