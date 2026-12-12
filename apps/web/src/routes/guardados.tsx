import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts/seo'
import { createFileRoute } from '@tanstack/react-router'
import { SavedPage } from '@/features/saved/saved-page'
import { SAVED_DESCRIPTION, SAVED_TITLE } from '@/features/saved/seo'

/**
 * `/guardados`: inmuebles guardados en este navegador, sin cuenta. Pública pero no
 * indexable (cada visitante ve los suyos). En producción Caddy entrega el HTML pre-renderizado
 * (`guardados.html`, con la lista como isla); esta ruta es el respaldo dentro de la SPA.
 */
export const Route = createFileRoute('/guardados')({
  head: () => ({
    meta: [
      { title: SAVED_TITLE },
      { name: 'description', content: SAVED_DESCRIPTION },
      { name: 'robots', content: ROBOTS_NOINDEX },
    ],
  }),
  component: SavedPage,
})
