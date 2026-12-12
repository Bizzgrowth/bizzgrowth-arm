import type { PublicProperty } from '@inmobiliaria/contracts'
import { SaveButton } from './save-button'
import { savedFromProperty } from './saved-snapshot'
import { ShareButton } from './share-button'
import { useRecordView } from './viewed-store'

/**
 * "Guardar" y "Compartir" de la ficha pública, arriba a la derecha junto a "Volver" (patrón
 * Airbnb): a la vista en todos los anchos sin competir con el contacto (tarjeta lateral en
 * escritorio, barra fija en móvil). En móvil solo los iconos.
 */
export function PropertyActions({ property: p, slug }: { property: PublicProperty; slug: string }) {
  // la ficha abierta entra en "Vistos recientemente" (solo en este navegador). Va aquí, que
  // ya está montado en la ficha, para no hacer crecer property-detail-page.tsx.
  useRecordView(p.id)
  return (
    <div className="-mr-3 flex shrink-0 items-center gap-0.5">
      <ShareButton title={p.title} slug={slug} id={p.id} />
      <SaveButton
        variant="pill"
        id={p.id}
        title={p.title}
        input={() => savedFromProperty(p, slug)}
      />
    </div>
  )
}
