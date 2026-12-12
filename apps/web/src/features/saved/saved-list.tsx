import type { PortalListItem } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { PortalCard } from '@/features/portal/portal-card'
import { PORTAL_GRID } from '@/features/portal/portal-grid'
import { PortalCardSkeleton } from '@/features/portal/portal-skeletons'
import { PUBLIC_RETRY_HINT } from '@/features/public/public-copy'
import { cn } from '@/lib/utils'
import { useHydrated } from '@/public-app/use-hydrated'
import { savedPropertiesQuery } from './api'
import { publicToast } from './public-toast'
import { RemoveButton, SavedEmpty, SnapshotCard } from './saved-cards'
import {
  clearSaved,
  removeSaved,
  restoreSaved,
  type SavedEntry,
  useSavedEntries,
} from './saved-store'

/*
 * Lista de `/guardados`: lo guardado en ESTE navegador, del más reciente al más antiguo.
 * La API confirma cuáles siguen publicados (`GET /public/portal/saved`): esos se pintan con la
 * tarjeta del portal y SUS datos de hoy (precio oculto incluido); los demás, en gris como "Ya no
 * está disponible" con la instantánea. Mientras llega la respuesta, la instantánea sin precio.
 * Al hidratar (HTML del build) aún no se sabe qué hay guardado: esqueletos, nunca el estado vacío.
 */

function remove(entry: SavedEntry) {
  removeSaved(entry.id)
  publicToast('Quitado de guardados', { label: 'Deshacer', onClick: () => restoreSaved(entry) })
}

function Toolbar({ entries }: { entries: readonly SavedEntry[] }) {
  const [confirming, setConfirming] = useState(false)
  const n = entries.length
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="text-muted-foreground" aria-live="polite">
        {n === 1 ? '1 inmueble guardado' : `${n} inmuebles guardados`}
      </p>
      {confirming ? (
        <div className="flex items-center gap-2">
          <span className="text-sm">¿Vaciar todos?</span>
          <Button
            variant="destructive"
            onClick={() => {
              const before = [...entries]
              clearSaved()
              setConfirming(false)
              publicToast('Guardados vaciados', {
                label: 'Deshacer',
                onClick: () => restoreSaved(before),
              })
            }}
          >
            Sí, vaciar
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Cancelar
          </Button>
        </div>
      ) : (
        <Button variant="outline" onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden="true" />
          Vaciar
        </Button>
      )}
    </div>
  )
}

function Skeletons({ count }: { count: number }) {
  return (
    <ul className={cn(PORTAL_GRID, 'mt-2')} aria-busy="true" aria-label="Cargando guardados">
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: marcadores estáticos
        <PortalCardSkeleton key={i} />
      ))}
    </ul>
  )
}

export function SavedList() {
  const hydrated = useHydrated()
  const entries = useSavedEntries()
  const ids = useMemo(() => entries.map((e) => e.id), [entries])
  const query = useQuery(savedPropertiesQuery(ids))
  const live = useMemo(
    () => new Map<string, PortalListItem>((query.data?.items ?? []).map((p) => [p.id, p])),
    [query.data],
  )

  if (!hydrated) return <Skeletons count={4} />
  if (entries.length === 0) return <SavedEmpty />

  // Solo con la respuesta de ESTOS ids (no la anterior que se sigue mostrando) se sabe qué falta.
  const settled = query.isSuccess && !query.isPlaceholderData
  const available: { entry: SavedEntry; item: PortalListItem }[] = []
  const gone: SavedEntry[] = []
  const pending: SavedEntry[] = []
  for (const entry of entries) {
    const item = live.get(entry.id)
    if (item) available.push({ entry, item })
    else if (settled) gone.push(entry)
    else pending.push(entry)
  }

  return (
    <div className="grid gap-6">
      <Toolbar entries={entries} />
      {query.isError && !query.data ? (
        <QueryErrorState
          error={query.error}
          title="No pudimos cargar tus guardados"
          description={PUBLIC_RETRY_HINT}
          onRetry={() => void query.refetch()}
        />
      ) : (
        (available.length > 0 || pending.length > 0) && (
          <ul className={cn(PORTAL_GRID, 'mt-2')} aria-label="Inmuebles guardados">
            {available.map(({ entry, item }, i) => (
              <PortalCard
                key={entry.id}
                property={item}
                priority={i === 0}
                footer={<RemoveButton title={item.title} onClick={() => remove(entry)} />}
              />
            ))}
            {pending.map((entry) => (
              <SnapshotCard
                key={entry.id}
                entry={entry}
                state="pending"
                onRemove={() => remove(entry)}
              />
            ))}
          </ul>
        )
      )}
      {gone.length > 0 && (
        <section aria-labelledby="ya-no-disponibles" className="grid gap-4 border-t pt-10">
          <div className="grid gap-1">
            <h2
              id="ya-no-disponibles"
              className="font-medium font-serif text-2xl leading-tight tracking-tight sm:text-3xl"
            >
              Ya no están disponibles
            </h2>
            <p className="text-muted-foreground">
              Se vendieron, se arrendaron o ya no están en oferta.
            </p>
          </div>
          <ul className={cn(PORTAL_GRID, 'mt-2')}>
            {gone.map((entry) => (
              <SnapshotCard
                key={entry.id}
                entry={entry}
                state="gone"
                onRemove={() => remove(entry)}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
