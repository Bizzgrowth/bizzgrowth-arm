import type { OwnerDetail } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { CalendarClock, House, Plus, SearchX, UserRound } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useCallback, useState } from 'react'
import { SortSelect, ViewToggle } from '@/components/shared/list-controls'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { SEARCH_DEBOUNCE_MS } from '@/components/shared/use-debounced-value'
import { usePrefetchNextPage } from '@/components/shared/use-prefetch-next-page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DataToolbar, ToolbarLabel } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { usePermissions } from '@/features/auth/use-permissions'
import { ImportButton } from '@/features/imports/components/import-button'
import { cn } from '@/lib/utils'
import { fade } from '@/motion/presets'
import { ownerListQuery } from '../queries'
import type { OwnerSearch } from '../search'
import { OwnerDetailSheet } from './owner-detail-sheet'
import { OwnerFormDialog } from './owner-form-dialog'
import { OwnerCard, OwnerCardSkeleton, OwnerTable, OwnerTableSkeleton } from './owner-list'

const ALL = 'all'

const SORT_OPTIONS = [
  { value: 'name', label: 'Nombre (A–Z)' },
  { value: 'recent', label: 'Más recientes' },
] as const

export function OwnersPage() {
  const search = useSearch({ from: '/_app/owners' })
  const navigate = useNavigate({ from: '/owners' })
  const { can } = usePermissions()
  const canWrite = can('owners:write')
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery(
    ownerListQuery(search),
  )
  const qc = useQueryClient()
  // La página siguiente ya está en caché al pulsar "Siguiente".
  usePrefetchNextPage(
    data?.page,
    data?.totalPages,
    (page) => qc.prefetchQuery(ownerListQuery({ ...search, page })),
    JSON.stringify({ q: search.q, approval: search.approval, sort: search.sort }),
  )
  const [editing, setEditing] = useState<OwnerDetail | undefined>()
  const [editOpen, setEditOpen] = useState(false)

  const setSearch = (patch: Partial<OwnerSearch>, resetPage = true) =>
    void navigate({
      search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }),
      replace: true,
      resetScroll: false,
    })

  const filtered = !!(search.q || search.approval)
  const createOpen = !!search.new && canWrite

  const view = search.view === 'table' ? 'table' : 'grid'
  // Estable: las tarjetas memoizadas no se vuelven a pintar en cada render de la página.
  const openOwner = useCallback(
    (id: string) =>
      void navigate({
        search: (prev) => ({ ...prev, owner: id }),
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  )
  const editOwner = useCallback((owner: OwnerDetail) => {
    setEditing(owner)
    setEditOpen(true)
  }, [])
  const newOwner = () => setSearch({ new: true }, false)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Propietarios"
        description="Los dueños de los inmuebles que administras. Guarda cómo contactarlos, qué propiedades son suyas y si deben aprobar cada visita: el Empleado IA lo tiene en cuenta al agendar citas."
        actions={<ImportButton entity="owners" />}
      />

      <DataToolbar
        search={search.q ?? ''}
        onSearchChange={(q) => setSearch({ q: q || undefined })}
        searchPlaceholder="Buscar por nombre, teléfono o correo…"
        debounceMs={SEARCH_DEBOUNCE_MS}
        filters={
          <Select
            value={search.approval ?? ALL}
            onValueChange={(v) =>
              setSearch({ approval: v === ALL ? undefined : (v as 'yes' | 'no') })
            }
          >
            <SelectTrigger className="w-[13rem]" aria-label="Filtrar por aprobación de visitas">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas las visitas</SelectItem>
              <SelectItem value="yes">Aprueban cada visita</SelectItem>
              <SelectItem value="no">Visitas libres</SelectItem>
            </SelectContent>
          </Select>
        }
        sort={
          <SortSelect
            value={search.sort ?? 'name'}
            options={SORT_OPTIONS}
            onChange={(v) => setSearch({ sort: v === 'recent' ? 'recent' : undefined })}
          />
        }
        view={
          <ViewToggle
            value={view}
            onChange={(v) => setSearch({ view: v === 'table' ? 'table' : undefined }, false)}
          />
        }
        primary={
          canWrite && (
            <Button onClick={newOwner}>
              <Plus />
              <ToolbarLabel>Nuevo propietario</ToolbarLabel>
            </Button>
          )
        }
      />

      {isError ? (
        <Card className="py-0">
          <EmptyState
            icon={SearchX}
            title="No se pudieron cargar los propietarios"
            description={error.message}
            actions={
              <Button variant="outline" onClick={() => void refetch()}>
                Reintentar
              </Button>
            }
          />
        </Card>
      ) : isPending ? (
        view === 'grid' ? (
          <div
            className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3"
            aria-busy="true"
          >
            {Array.from({ length: 6 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
              <OwnerCardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <Card className="gap-0 overflow-hidden py-0" aria-busy="true">
            <OwnerTableSkeleton />
          </Card>
        )
      ) : data.items.length === 0 ? (
        filtered ? (
          <Card className="py-0">
            <EmptyState
              icon={SearchX}
              title="Sin coincidencias"
              description="Ningún propietario coincide con la búsqueda o los filtros."
              actions={
                <Button
                  variant="outline"
                  onClick={() => setSearch({ q: undefined, approval: undefined })}
                >
                  Limpiar filtros
                </Button>
              }
            />
          </Card>
        ) : (
          <OwnersEmptyState canWrite={canWrite} onCreate={newOwner} />
        )
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <m.section
            key={view}
            variants={fade}
            initial="hidden"
            animate="visible"
            exit="exit"
            aria-label="Propietarios"
            aria-busy={isPlaceholderData || undefined}
            className={cn('transition-opacity duration-200', isPlaceholderData && 'opacity-60')}
          >
            {view === 'grid' ? (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <AnimatePresence mode="popLayout" initial={false}>
                  {data.items.map((o, i) => (
                    <OwnerCard
                      key={o.id}
                      owner={o}
                      onOpen={openOwner}
                      onEdit={editOwner}
                      index={i}
                    />
                  ))}
                </AnimatePresence>
              </div>
            ) : (
              <Card className="gap-0 overflow-hidden py-0">
                <OwnerTable owners={data.items} onOpen={openOwner} onEdit={editOwner} />
              </Card>
            )}
          </m.section>
        </AnimatePresence>
      )}

      {data && data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          noun="propietarios"
          onPageChange={(page) => setSearch({ page: page > 1 ? page : undefined }, false)}
        />
      )}

      <OwnerDetailSheet
        ownerId={search.owner}
        onClose={() => setSearch({ owner: undefined }, false)}
        onEdit={editOwner}
      />

      <OwnerFormDialog
        open={createOpen}
        onOpenChange={(o) => !o && setSearch({ new: undefined }, false)}
        onSaved={(owner) => setSearch({ new: undefined, owner: owner.id }, false)}
      />
      <OwnerFormDialog open={editOpen} onOpenChange={setEditOpen} owner={editing} />
    </div>
  )
}

const STEPS = [
  {
    icon: UserRound,
    title: 'Registra al dueño',
    text: 'Nombre, teléfonos y cómo prefiere que lo contacten (WhatsApp, llamada o correo).',
  },
  {
    icon: House,
    title: 'Asócialo a sus inmuebles',
    text: 'Desde el formulario de cada propiedad eliges su propietario.',
  },
  {
    icon: CalendarClock,
    title: 'Define cómo se agendan las visitas',
    text: 'Si debe aprobar cada visita, el Empleado IA le pide confirmación y solo ofrece sus horarios.',
  },
] as const

/** Estado vacío explicativo: qué es un propietario y cómo empezar. */
function OwnersEmptyState({ canWrite, onCreate }: { canWrite: boolean; onCreate: () => void }) {
  return (
    <Card className="py-0">
      <EmptyState
        icon={UserRound}
        title="Aún no hay propietarios"
        description="Un propietario es el dueño de un inmueble que tu inmobiliaria administra. Tenerlo aquí te permite contactarlo rápido y que el Empleado IA respete sus reglas de visita."
        actions={
          canWrite && (
            <Button onClick={onCreate}>
              <Plus />
              Registrar el primero
            </Button>
          )
        }
      >
        <ol className="grid w-full max-w-3xl gap-3 text-left sm:grid-cols-3">
          {STEPS.map((step, i) => (
            <li
              key={step.title}
              className="grid content-start gap-1.5 rounded-xl border bg-muted/40 p-4"
            >
              <span className="flex items-center gap-2 font-medium text-sm">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-xs">
                  {i + 1}
                </span>
                {step.title}
              </span>
              <span className="text-muted-foreground text-xs leading-relaxed">{step.text}</span>
            </li>
          ))}
        </ol>
      </EmptyState>
    </Card>
  )
}
