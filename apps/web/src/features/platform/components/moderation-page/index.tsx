import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { StatusFilter } from '@/components/shared/status-filter'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { platformOverviewQuery } from '../../api'
import type { ModerationSearch } from '../../search'
import { ModerationSheet } from '../moderation-sheet'
import { MediaQueue } from './media-queue'
import { PropertiesQueue } from './properties-queue'

export { MediaCard } from './media-queue'
export { mediaSrc, ScoreBar, SEVERITY_STYLE, SensitivePreview, TenantChip } from './shared'

/**
 * Moderación de la consola (post-moderación): las ALERTAS del filtro automático sobre lo
 * que ya está publicado. Nada espera aprobación; la plataforma revisa y, si hace falta, oculta.
 */
export function ModerationPage() {
  const search = useSearch({ from: '/_app/plataforma/moderacion' })
  const navigate = useNavigate({ from: '/plataforma/moderacion' })
  const overview = useQuery(platformOverviewQuery).data?.moderation
  const tab = search.tab ?? 'properties'

  const setSearch = (patch: Partial<ModerationSearch>, resetPage = true) =>
    void navigate({
      search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }),
      replace: true,
      resetScroll: false,
    })

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow="Consola de plataforma"
        title="Moderación de contenido"
        description="Todo se publica al instante: aquí llegan los avisos del filtro automático sobre lo publicado. Márcalos como revisados o, si hace falta, oculta una propiedad o una foto; la inmobiliaria verá tu motivo."
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusFilter
          label="Qué revisar"
          value={tab}
          options={[
            {
              value: 'properties',
              label: 'Propiedades',
              count: overview?.pendingProperties,
              alert: (overview?.pendingProperties ?? 0) > 0,
            },
            {
              value: 'media',
              label: 'Fotos y videos',
              count: overview?.mediaInReview,
              alert: (overview?.mediaInReview ?? 0) > 0,
            },
          ]}
          onChange={(v) =>
            setSearch({ tab: v === 'media' ? 'media' : undefined, view: undefined, q: undefined })
          }
        />
        {search.tenant && (
          <Button variant="ghost" size="sm" onClick={() => setSearch({ tenant: undefined })}>
            <X />
            Todas las inmobiliarias
          </Button>
        )}
      </div>

      {tab === 'properties' ? (
        <PropertiesQueue search={search} setSearch={setSearch} />
      ) : (
        <MediaQueue search={search} setSearch={setSearch} />
      )}

      <ModerationSheet
        id={tab === 'properties' ? search.id : undefined}
        onClose={() => setSearch({ id: undefined }, false)}
      />
    </div>
  )
}
