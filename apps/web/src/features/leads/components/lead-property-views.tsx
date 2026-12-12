import type { LeadPropertyView } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { House, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { EntityPicker } from '@/components/shared/entity-picker'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCOPShort, formatRelative } from '@/features/properties/format'
import { usePropertyOptions } from '@/features/properties/queries'
import { listItem, spring } from '@/motion/presets'
import { useAddPropertyView, useRemovePropertyView } from '../mutations'
import { leadPropertyViewsQuery } from '../queries'

const SOURCE_TEXT: Record<string, string> = {
  manual: 'Agregada por el equipo',
  whatsapp_bot: 'Enviada por el Empleado IA',
  catalog: 'Vista en el catálogo',
}

function priceOf(p: LeadPropertyView['property']): string {
  if (p.operationType === 'rent' && p.rentPrice) return `${formatCOPShort(p.rentPrice)}/mes`
  return formatCOPShort(p.price)
}

/** Propiedades que el lead vio o le enviaron (agregar/quitar con actualización optimista). */
export function LeadPropertyViews({ leadId, canWrite }: { leadId: string; canWrite: boolean }) {
  const { data: views, isPending } = useQuery(leadPropertyViewsQuery(leadId))
  const add = useAddPropertyView(leadId)
  const remove = useRemovePropertyView(leadId)
  const [search, setSearch] = useState('')
  const [pickerOpenedOnce, setPickerOpenedOnce] = useState(false)
  const options = usePropertyOptions(search, canWrite && pickerOpenedOnce)
  const seen = new Set(views?.map((v) => v.propertyId))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Propiedades vistas</CardTitle>
        <CardDescription>
          Inmuebles que vio en el catálogo o le envió el Empleado IA.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {canWrite && (
          <div
            onFocusCapture={() => setPickerOpenedOnce(true)}
            onPointerDown={() => setPickerOpenedOnce(true)}
          >
            <EntityPicker
              title="Agregar propiedad"
              aria-label="Agregar propiedad vista"
              placeholder="Agregar propiedad vista…"
              searchPlaceholder="Buscar por título, zona o código…"
              emptyText="No hay propiedades con ese criterio"
              value={null}
              search={search}
              onSearchChange={setSearch}
              loading={options.isFetching}
              options={(options.data ?? []).map((p) => ({
                value: p.id,
                label: p.title,
                description: [p.propertyCode, p.zone, p.city].filter(Boolean).join(' · '),
                disabled: seen.has(p.id),
              }))}
              onChange={(id) => {
                if (id) add.mutate(id)
              }}
            />
          </div>
        )}
        {isPending ? (
          <div className="grid gap-2" aria-hidden="true">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : views && views.length > 0 ? (
          <ul className="grid gap-2">
            <AnimatePresence initial={false}>
              {views.map((v) => (
                <m.li
                  key={v.propertyId}
                  layout
                  variants={listItem}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  transition={spring.layout}
                  className="group relative flex items-center gap-3 rounded-xl border bg-card p-2 pr-10 transition-colors hover:bg-muted/40"
                >
                  <div className="size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                    {v.property.images[0] ? (
                      <img
                        src={v.property.images[0]}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : (
                      <House
                        className="m-auto mt-4 size-5 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="grid min-w-0 gap-0.5">
                    <Link
                      to="/properties/$id"
                      params={{ id: v.propertyId }}
                      className="truncate font-medium text-sm outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring/40"
                    >
                      {v.property.title}
                    </Link>
                    <span className="font-semibold text-primary text-xs tabular-nums">
                      {priceOf(v.property)}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      {SOURCE_TEXT[v.source] ?? v.source} · {formatRelative(v.viewedAt)}
                    </span>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => remove.mutate(v.propertyId)}
                      className="absolute top-2 right-2 z-10 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-70 transition-[background-color,color,opacity] hover:bg-destructive/10 hover:text-destructive hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      aria-label={`Quitar ${v.property.title}`}
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </m.li>
              ))}
            </AnimatePresence>
          </ul>
        ) : (
          <p className="py-4 text-center text-muted-foreground text-sm">
            Aún no ha visto propiedades.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
