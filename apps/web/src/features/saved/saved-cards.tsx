import { Heart, ImageOff, Search, X } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import type { SavedEntry } from './saved-store'

/*
 * Piezas de `/guardados` que se pintan con la INSTANTÁNEA guardada (sin la API):
 * la tarjeta mientras llega la respuesta (`pending`) y la de lo que ya no está publicado (`gone`,
 * en gris, sin enlace y con "Quitar"). Nunca precio: el precio solo sale de la API (ver
 * saved-store.ts). Mismas medidas que la tarjeta del portal: al llegar los datos nada salta.
 */

const location = (e: SavedEntry) => [e.snap.zone, e.snap.city].filter(Boolean).join(', ')

/** "Quitar" visible (además del corazón) en cada guardado. */
export function RemoveButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 font-medium text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
    >
      <X className="size-4" aria-hidden="true" />
      Quitar
      <span className="sr-only">: {title}</span>
    </button>
  )
}

export function SnapshotCard({
  entry,
  state,
  onRemove,
}: {
  entry: SavedEntry
  state: 'pending' | 'gone'
  onRemove: () => void
}) {
  const gone = state === 'gone'
  const type = entry.snap.propertyType ? PROPERTY_TYPE_LABELS[entry.snap.propertyType] : null
  const where = location(entry)
  return (
    <li className="flex min-w-0 flex-col gap-3" aria-busy={gone ? undefined : true}>
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
        {entry.snap.cover ? (
          <img
            src={entry.snap.cover}
            alt=""
            loading="lazy"
            decoding="async"
            className={cn('size-full object-cover', gone && 'opacity-55 grayscale')}
          />
        ) : (
          <div className="flex size-full items-center justify-center text-muted-foreground">
            <ImageOff className="size-7" aria-hidden="true" />
          </div>
        )}
        {gone && (
          <span className="absolute top-3 left-3 rounded-full bg-neutral-900/85 px-2.5 py-1 font-medium text-[0.72rem] text-white shadow-sm backdrop-blur">
            Ya no está disponible
          </span>
        )}
      </div>
      <div className={cn('grid min-w-0 gap-1 px-0.5', gone && 'text-muted-foreground')}>
        {gone ? (
          <p className="font-serif text-[1.15rem] leading-tight">Fuera del mercado</p>
        ) : (
          <Skeleton className="h-7 w-2/5" />
        )}
        <h3 className={cn('truncate font-medium text-[0.95rem]', !gone && 'text-foreground')}>
          {type ?? 'Inmueble'}
          <span className="sr-only">: {entry.snap.title}</span>
        </h3>
        {where && (
          <p className="truncate text-muted-foreground text-sm" title={where}>
            {where}
          </p>
        )}
        {gone && (
          <div className="mt-1">
            <RemoveButton title={entry.snap.title} onClick={onRemove} />
          </div>
        )}
      </div>
    </li>
  )
}

/** Sin guardados: qué es esto y a dónde ir. */
export function SavedEmpty() {
  return (
    <div className="mx-auto grid max-w-lg justify-items-center gap-5 py-14 text-center sm:py-20">
      <div className="relative grid size-20 place-items-center rounded-full bg-[#e5484d]/10 text-[#e5484d]">
        <span
          aria-hidden="true"
          className="absolute inset-0 animate-[ring-pulse_2.4s_ease-out_infinite] rounded-full border border-[#e5484d]/35 motion-reduce:hidden"
        />
        <Heart className="size-9" aria-hidden="true" />
      </div>
      <div className="grid gap-2">
        <h2 className="font-medium font-serif text-3xl leading-tight tracking-tight">
          Aún no tienes guardados
        </h2>
        <p className="text-muted-foreground">
          Toca el corazón de cualquier inmueble para guardarlo aquí y compararlo con calma. Se
          guardan en este navegador, sin cuenta ni registro.
        </p>
      </div>
      <a href="/" className={buttonVariants({ size: 'lg' })}>
        <Search aria-hidden="true" />
        Explorar inmuebles
      </a>
    </div>
  )
}
