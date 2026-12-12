import { Heart } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Island, useStaticRender } from '@/public-app/static-render'
import { useSavedCount } from './saved-store'

/** Ruta de la página de guardados. */
export const SAVED_PATH = '/guardados'

/**
 * Acceso a `/guardados` en la cabecera pública con el número de guardados. Solo el icono
 * en móvil (el texto desde `sm`). El número no está en el HTML del build (no se conoce hasta leer
 * el navegador): aparece al hidratar, encima del icono y sin mover nada.
 */
export function SavedLinkButton({
  overlay = false,
  compact = false,
}: {
  overlay?: boolean
  /** Solo el icono también entre 1024 y 1279 px (la cabecera del portal lleva su menú). */
  compact?: boolean
}) {
  const count = useSavedCount()
  return (
    <a
      href={SAVED_PATH}
      className={cn(
        buttonVariants({ variant: 'ghost' }),
        'min-w-10 px-2.5 sm:px-3',
        overlay && 'text-white hover:bg-white/15 hover:text-white',
      )}
    >
      <span className={cn('relative inline-flex', count > 0 && 'sm:mr-1.5')} aria-hidden="true">
        <Heart className={cn('size-[1.125rem]', count > 0 && 'fill-current')} />
        {count > 0 && (
          <span className="absolute -top-2 -right-2.5 grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-[#e5484d] px-1 font-semibold text-[0.65rem] text-white tabular-nums leading-none shadow-sm">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </span>
      <span className={cn('max-sm:sr-only', compact && 'lg:max-xl:sr-only')}>Guardados</span>
      {count > 0 && <span className="sr-only"> ({count})</span>}
    </a>
  )
}

/** En el HTML estático es la isla `saved-link`; en el panel y en `/p/*`, el enlace directo. */
export function SavedHeaderLink({
  overlay = false,
  compact = false,
}: {
  overlay?: boolean
  compact?: boolean
}) {
  const isStatic = useStaticRender()
  if (isStatic) {
    const props = { ...(overlay ? { overlay } : {}), ...(compact ? { compact } : {}) }
    return <Island name="saved-link" props={Object.keys(props).length ? props : undefined} />
  }
  return <SavedLinkButton overlay={overlay} compact={compact} />
}
