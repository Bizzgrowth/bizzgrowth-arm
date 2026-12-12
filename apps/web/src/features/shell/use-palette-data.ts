import { useNavigate } from '@tanstack/react-router'
import { ArrowRight, House, UserRound, Users } from 'lucide-react'
import { usePermissions } from '@/features/auth/use-permissions'
import type { PaletteItem } from './palette-commands'
import {
  PALETTE_DOMAINS,
  PALETTE_MIN_QUERY,
  type PaletteEntityKind,
  useDebouncedValue,
  usePaletteDomain,
} from './palette-search'

const KIND_ICON = { lead: Users, property: House, owner: UserRound } as const
const KIND_GROUP = { lead: 'Leads', property: 'Propiedades', owner: 'Propietarios' } as const

export interface PaletteData {
  items: PaletteItem[]
  /** Alguna búsqueda permitida está en curso (o el texto aún no se ha enviado). */
  loading: boolean
  /** Dominios cuya búsqueda falló (para avisar y ofrecer reintentar). */
  failed: string[]
  retry: () => void
  /** Dominios que el rol puede buscar (texto del marcador). */
  domains: string[]
}

/**
 * Resultados de datos como ítems de la paleta: hasta 5 por dominio y, si hay más, "Ver los N
 * resultados en …", que abre el listado con la misma búsqueda (`?q=`).
 */
export function usePaletteData(rawQuery: string, close: () => void): PaletteData {
  const navigate = useNavigate()
  const { can } = usePermissions()
  const typed = rawQuery.trim()
  const search = useDebouncedValue(typed)
  const allowed: Record<PaletteEntityKind, boolean> = {
    lead: can('leads:read'),
    property: can('properties:read'),
    owner: can('owners:read'),
  }
  const results = {
    lead: usePaletteDomain('lead', search, allowed.lead),
    property: usePaletteDomain('property', search, allowed.property),
    owner: usePaletteDomain('owner', search, allowed.owner),
  }
  const active = typed.length >= PALETTE_MIN_QUERY
  const items: PaletteItem[] = []
  const failed: string[] = []
  let loading = false

  const open = (kind: PaletteEntityKind, id: string) => () => {
    close()
    if (kind === 'lead') void navigate({ to: '/leads/$id', params: { id } })
    else if (kind === 'property') void navigate({ to: '/properties/$id', params: { id } })
    else void navigate({ to: '/owners', search: { owner: id } })
  }
  const openList = (kind: PaletteEntityKind, q: string) => () => {
    close()
    if (kind === 'lead') void navigate({ to: '/leads', search: { q } })
    else if (kind === 'property') void navigate({ to: '/properties', search: { q } })
    else void navigate({ to: '/owners', search: { q } })
  }

  for (const { kind, label } of PALETTE_DOMAINS) {
    if (!allowed[kind] || !active) continue
    const r = results[kind]
    // Datos de un texto anterior (placeholder) se muestran, pero se indica que sigue buscando.
    if (r.isFetching || search !== typed) loading = true
    if (r.isError) failed.push(label)
    const data = r.data
    if (!data || search.length < PALETTE_MIN_QUERY) continue
    for (const e of data.items) {
      items.push({
        id: `${kind}-${e.id}`,
        label: e.title,
        detail: e.subtitle,
        group: KIND_GROUP[kind],
        icon: KIND_ICON[kind],
        highlight: true,
        run: open(kind, e.id),
      })
    }
    if (data.total > data.items.length) {
      items.push({
        id: `${kind}-all`,
        label: `Ver los ${data.total} resultados en ${label}`,
        group: KIND_GROUP[kind],
        icon: ArrowRight,
        run: openList(kind, search),
      })
    }
  }

  return {
    items,
    loading,
    failed,
    retry: () => {
      for (const { kind } of PALETTE_DOMAINS) {
        if (results[kind].isError) void results[kind].refetch()
      }
    },
    domains: PALETTE_DOMAINS.filter((d) => allowed[d.kind]).map((d) => d.label),
  }
}
