import {
  leadListItemSchema,
  ownerListItemSchema,
  paginatedSchema,
  propertyListItemSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { formatPhone } from '@/components/shared/formatters'
import type { Permission } from '@/features/auth/permissions'
import { api } from '@/lib/api-client'
import { LEAD_STATUS_LABELS, PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/*
 * Búsqueda de DATOS de la paleta de comandos: leads, propiedades y propietarios con los
 * mismos endpoints de listado y su parámetro `search` (la API filtra por tenant, rol y RLS). Cada
 * dominio solo se consulta si el rol tiene su permiso de lectura (misma matriz que el menú): un
 * rol sin permiso no dispara la petición ni ve el grupo.
 */

export type PaletteEntityKind = 'lead' | 'property' | 'owner'

export interface PaletteEntity {
  kind: PaletteEntityKind
  id: string
  title: string
  subtitle: string
}

/** Mínimo de caracteres para buscar datos (con 1 la API devolvería casi todo). */
export const PALETTE_MIN_QUERY = 2
/** Resultados por dominio (la lista completa está a un "Ver todos" de distancia). */
export const PALETTE_PAGE_SIZE = 5
const DEBOUNCE_MS = 220

export const PALETTE_DOMAINS: readonly {
  kind: PaletteEntityKind
  label: string
  permission: Permission
}[] = [
  { kind: 'lead', label: 'Leads', permission: 'leads:read' },
  { kind: 'property', label: 'Propiedades', permission: 'properties:read' },
  { kind: 'owner', label: 'Propietarios', permission: 'owners:read' },
]

const leadPage = paginatedSchema(leadListItemSchema)
const propertyPage = paginatedSchema(propertyListItemSchema)
const ownerPage = paginatedSchema(ownerListItemSchema)

const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')

async function fetchDomain(
  kind: PaletteEntityKind,
  search: string,
  signal: AbortSignal,
): Promise<{ items: PaletteEntity[]; total: number }> {
  const query = { search, pageSize: PALETTE_PAGE_SIZE, page: 1 }
  if (kind === 'lead') {
    const page = await api.get('/v1/leads', { query, schema: leadPage, signal })
    return {
      total: page.total,
      items: page.items.map((l) => ({
        kind,
        id: l.id,
        title:
          l.name ??
          (l.phone ? formatPhone(l.phone) : null) ??
          l.channelHandle ??
          'Cliente sin nombre',
        subtitle: join(
          LEAD_STATUS_LABELS[l.status],
          l.name && l.phone ? formatPhone(l.phone) : null,
          l.email,
        ),
      })),
    }
  }
  if (kind === 'property') {
    const page = await api.get('/v1/properties', { query, schema: propertyPage, signal })
    return {
      total: page.total,
      items: page.items.map((p) => ({
        kind,
        id: p.id,
        title: p.title,
        subtitle: join(
          p.propertyCode,
          PROPERTY_TYPE_LABELS[p.propertyType],
          [p.zone, p.city].filter(Boolean).join(', '),
        ),
      })),
    }
  }
  const page = await api.get('/v1/owners', { query, schema: ownerPage, signal })
  return {
    total: page.total,
    items: page.items.map((o) => ({
      kind,
      id: o.id,
      title: o.name,
      subtitle: join(
        formatPhone(o.phone),
        o.propertyCount === 1 ? '1 propiedad' : `${o.propertyCount} propiedades`,
      ),
    })),
  }
}

const DOMAIN_KEYS = {
  lead: queryKeys.leads,
  property: queryKeys.properties,
  owner: queryKeys.owners,
} as const

const DOMAIN_STALE = {
  lead: STALE_TIMES.leads,
  property: STALE_TIMES.properties,
  owner: STALE_TIMES.owners,
} as const

/** Valor que solo cambia tras `ms` sin cambios (no una petición por tecla). */
export function useDebouncedValue<T>(value: T, ms = DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}

/** Consulta de un dominio; deshabilitada sin permiso o con texto corto. */
export function usePaletteDomain(kind: PaletteEntityKind, search: string, allowed: boolean) {
  const enabled = allowed && search.length >= PALETTE_MIN_QUERY
  return useQuery({
    queryKey: DOMAIN_KEYS[kind].list({ search, pageSize: PALETTE_PAGE_SIZE, palette: true }),
    queryFn: ({ signal }) => fetchDomain(kind, search, signal),
    staleTime: DOMAIN_STALE[kind],
    placeholderData: keepPreviousData,
    enabled,
    retry: false,
  })
}
