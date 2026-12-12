import type { PublicProperty } from '@inmobiliaria/contracts'
import { lazy, Suspense } from 'react'
import { SIMILAR_ANCHOR } from './reserved-panel'
import { useNearViewport } from './use-near-viewport'

// Todo lo de "Inmuebles similares" (consulta, tarjetas, esqueleto) va en su chunk y solo se
// descarga al acercarse al final de la ficha (como el mapa): nada nuevo en el primer pintado.
const SimilarProperties = lazy(() =>
  import('./similar-properties').then((m) => ({ default: m.SimilarProperties })),
)

/**
 * "Inmuebles similares" al final de la ficha. Mientras está lejos solo hay un marcador de
 * 1 px; si la API no devuelve ninguno, no se pinta nada.
 */
export function SimilarSection({ slug, property }: { slug: string; property: PublicProperty }) {
  const [ref, near] = useNearViewport<HTMLDivElement>()
  return (
    <div ref={ref} id={SIMILAR_ANCHOR} className="min-h-px scroll-mt-24">
      {near && (
        <Suspense fallback={null}>
          <SimilarProperties slug={slug} property={property} />
        </Suspense>
      )}
    </div>
  )
}
