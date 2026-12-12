import type { ModerationMediaItem } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import {
  Check,
  Clapperboard,
  Eye,
  EyeOff,
  ImageIcon,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatRelative } from '@/components/shared/formatters'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { StatusFilter } from '@/components/shared/status-filter'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import { moderationMediaQuery, useDecideMedia } from '../../api'
import type { ModerationSearch } from '../../search'
import {
  mediaSrc,
  QueueError,
  ScoreBar,
  SensitivePreview,
  type SetSearch,
  TenantChip,
} from './shared'

/** Fotos y videos con alertas del filtro: visibles con aviso, u ocultos por contenido adulto. */
export function MediaQueue({
  search,
  setSearch,
}: {
  search: ModerationSearch
  setSearch: SetSearch
}) {
  const view = search.view ?? 'open'
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery(
    moderationMediaQuery(search),
  )
  return (
    <>
      <StatusFilter
        label="Filtrar alertas"
        value={view}
        options={[
          { value: 'open', label: 'Sin revisar', dot: 'bg-warning' },
          { value: 'reviewed', label: 'Revisadas', dot: 'bg-success' },
          { value: 'hidden', label: 'Ocultas', dot: 'bg-destructive' },
        ]}
        onChange={(v) => setSearch({ view: v === 'open' ? undefined : v })}
      />
      {isError ? (
        <QueueError message={error.message} retry={() => void refetch()} />
      ) : isPending ? (
        <div
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          aria-busy="true"
        >
          {Array.from({ length: 4 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <Skeleton key={i} className="aspect-[4/5] rounded-2xl" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <Card className="py-0">
          <EmptyState
            icon={ShieldCheck}
            title={view === 'open' ? 'Sin alertas por revisar' : 'Sin archivos'}
            description={
              view === 'open'
                ? 'El filtro automático no ha marcado fotos ni videos dudosos.'
                : view === 'hidden'
                  ? 'Aquí aparecen las fotos y videos ocultos por el filtro o por la plataforma.'
                  : 'Aquí aparecen las alertas de fotos y videos que ya revisaste.'
            }
          />
        </Card>
      ) : (
        <ul
          aria-label="Fotos y videos con alertas"
          className={cn(
            'grid grid-cols-1 gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
            isPlaceholderData && 'opacity-60',
          )}
        >
          <AnimatePresence initial={false}>
            {data.items.map((item) => (
              <MediaCard key={item.id} item={item} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      {data && data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          noun="archivos"
          onPageChange={(page) => setSearch({ page: page > 1 ? page : undefined }, false)}
        />
      )}
    </>
  )
}

export function MediaCard({ item }: { item: ModerationMediaItem }) {
  const decide = useDecideMedia()
  const [hideOpen, setHideOpen] = useState(false)
  const hidden = item.status === 'rejected'
  const open = item.alertStatus === 'open'
  const busy = (d: string) => decide.isPending && decide.variables?.decision === d
  const run = (decision: 'reviewed' | 'unhide', done: string) =>
    decide.mutate(
      { id: item.id, decision },
      { onSuccess: () => toast.success(done), onError: (e) => toast.error(e.message) },
    )
  const reviewed = () =>
    run(
      'reviewed',
      item.blocksPublication
        ? 'Revisada: su propiedad se publica cuando la quiten'
        : hidden
          ? 'Revisada: sigue oculta'
          : 'Revisada: sigue publicada',
    )
  const entries = tidyEntries([
    hidden
      ? {
          type: 'item',
          id: 'unhide',
          icon: <Eye />,
          label: 'Mostrar',
          disabled: !item.restorable || decide.isPending,
          onSelect: () => run('unhide', 'Se mostrará de nuevo al terminar de procesarse'),
        }
      : {
          type: 'item',
          id: 'hide',
          icon: <EyeOff />,
          label: 'Ocultar del portal',
          destructive: true,
          onSelect: () => setHideOpen(true),
        },
    {
      type: 'item',
      id: 'reviewed',
      icon: <Check />,
      label: open ? 'Marcar como revisada' : 'Ya revisada',
      disabled: !open || decide.isPending,
      onSelect: reviewed,
    },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <m.li
        layout="position"
        variants={listItem}
        initial="hidden"
        animate="visible"
        exit="exit"
        className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs"
      >
        <div className="relative">
          <SensitivePreview
            src={mediaSrc(item.previewUrl)}
            alt={item.kind === 'video' ? 'Cuadro del video con alerta' : 'Foto con alerta'}
            sensitive
            kind={item.kind}
            className="aspect-[4/3] w-full"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5">
            <Badge className="border-white/20 bg-black/55 text-white backdrop-blur-sm">
              {item.kind === 'video' ? (
                <Clapperboard aria-hidden="true" />
              ) : (
                <ImageIcon aria-hidden="true" />
              )}
              {item.kind === 'video' ? 'Video' : 'Foto'}
            </Badge>
            <Badge variant={hidden ? 'destructive' : 'warning'} className="bg-card/95">
              {hidden ? <EyeOff aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
              {item.blocksPublication
                ? 'Impide publicar'
                : hidden
                  ? 'Oculta'
                  : 'Publicada con aviso'}
            </Badge>
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-3 p-4">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <ScoreBar score={item.score} />
            </div>
            <RowActionsMenu
              entries={entries}
              label={`Acciones de ${item.kind === 'video' ? 'el video' : 'la foto'} con alerta`}
              className="-mr-1.5"
            />
          </div>
          <div className="grid min-w-0 gap-1 text-sm">
            <TenantChip tenant={item.tenant} />
            {item.properties.length > 0 ? (
              <span className="truncate text-muted-foreground text-xs">
                En: {item.properties.map((p) => p.title).join(' · ')}
              </span>
            ) : (
              <span className="text-muted-foreground text-xs">
                Aún no está en ninguna propiedad
              </span>
            )}
            <span className="text-muted-foreground text-xs">{formatRelative(item.createdAt)}</span>
          </div>
          {item.reason && (
            <p className="line-clamp-3 break-words rounded-lg bg-muted/60 px-2.5 py-1.5 text-muted-foreground text-xs">
              {item.reason}
            </p>
          )}
          <div className="mt-auto grid grid-cols-2 gap-2">
            {hidden ? (
              <Button
                variant="outline"
                disabled={!item.restorable}
                title={item.restorable ? undefined : 'Ya no se conserva el original'}
                loading={busy('unhide')}
                onClick={() => run('unhide', 'Se mostrará de nuevo al terminar de procesarse')}
              >
                <Eye />
                Mostrar
              </Button>
            ) : (
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                title="Ocultar del portal"
                onClick={() => setHideOpen(true)}
              >
                <EyeOff />
                {/* Corto: «del portal» no cabía junto a «Revisada» en la tarjeta. */}
                Ocultar
              </Button>
            )}
            <Button disabled={!open} loading={busy('reviewed')} onClick={reviewed}>
              <Check />
              {open ? 'Revisada' : 'Ya revisada'}
            </Button>
          </div>
        </div>
        <ConfirmDialog
          open={hideOpen}
          onOpenChange={setHideOpen}
          title={item.kind === 'video' ? 'Ocultar el video' : 'Ocultar la foto'}
          description="Sale del portal, del catálogo y del Empleado IA; la propiedad sigue publicada. Se borran sus versiones públicas: si fue un error, la inmobiliaria deberá subirla de nuevo. Verá tu motivo en su panel."
          confirmLabel="Ocultar"
          destructive
          loading={decide.isPending}
          reason={{
            label: 'Motivo (lo verá la inmobiliaria)',
            placeholder: 'Ej.: muestra personas en ropa interior; usa fotos del inmueble',
            required: true,
            maxLength: 500,
          }}
          onConfirm={(reason) =>
            decide.mutate(
              { id: item.id, decision: 'hide', reason },
              {
                onSuccess: () => {
                  setHideOpen(false)
                  toast.success('Oculta: la inmobiliaria verá el motivo')
                },
                onError: (e) => toast.error(e.message),
              },
            )
          }
        />
      </m.li>
    </ActionContextMenu>
  )
}
