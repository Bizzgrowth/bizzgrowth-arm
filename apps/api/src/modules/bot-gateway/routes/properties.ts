import { ok } from '@inmobiliaria/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { leadPropertyViews, leads, properties, tenants } from '../../../db/schema'
import { errors } from '../../../lib/errors'
import { assistantSendable, type BotMediaItem } from '../../messaging/assistant-media'
import {
  approximateLabel,
  propertyLocations,
  shareableAddress,
} from '../../messaging/location-privacy'
import { usableMediaUrls } from '../../property-media/whatsapp'
import { parseSettings } from '../../public/service'
import { recordAssistantSearch } from '../../team-reports/search-log'
import { assertTenant, assertTurnLead } from '../auth'
import * as s from '../schemas'
import { searchTerms } from './property-lookup'
import { type BotRouteContext, type BotRouter, jsonBody, num, parse } from './shared'

// Propiedades: búsqueda (B.1) y registro de propiedades vistas (B.4).

interface PropertySqlRow {
  id: string
  title: string
  property_type: string
  operation_type: string
  price: string
  rent_price: string | null
  admin_fee: string | null
  currency: string
  address: string | null
  city: string
  zone: string | null
  bedrooms: number | null
  bathrooms: string | null
  total_area: string | null
  images: string[]
  videos: string[]
  /** la selección para el asistente (la función devuelve la fila completa). */
  assistant_media: string[] | null
  property_code: string | null
  is_featured: boolean | null
  parking_spots: number | null
  amenities: string[] | null
  [key: string]: unknown
}

/**
 * habitaciones/baños para el Empleado IA. En casas y apartamentos un 0 es «la inmobiliaria
 * aún no dio el dato» (no «0 habitaciones»): se entrega null y la IA responde que lo confirma el
 * asesor. Lotes, bodegas y locales conservan su valor.
 */
export function roomCount<T extends number | string | null>(
  propertyType: string | null | undefined,
  value: T,
): T | null {
  const residential = propertyType === 'apartment' || propertyType === 'house'
  if (residential && value !== null && Number(value) === 0) return null
  return value
}

/** Parámetros de búsqueda del portal (`/p/{slug}`, `public-catalog/search.ts`). */
export function catalogSearchUrl(
  publicAppUrl: string,
  slug: string,
  f: {
    operation_type?: string
    property_type?: string
    city?: string
    zone?: string
    bedrooms_min?: number
    price_min?: number
    price_max?: number
    text?: string | null
  },
): string {
  const q = new URLSearchParams()
  const put = (k: string, v: string | number | null | undefined) => {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
  }
  put('q', f.text)
  put('operationType', f.operation_type)
  put('propertyType', f.property_type)
  put('city', f.city)
  put('zone', f.zone)
  put('bedroomsMin', f.bedrooms_min && f.bedrooms_min > 0 ? f.bedrooms_min : undefined)
  put('priceMin', f.price_min ? Math.round(f.price_min) : undefined)
  put('priceMax', f.price_max ? Math.round(f.price_max) : undefined)
  const qs = q.toString()
  return `${publicAppUrl.replace(/\/+$/, '')}/p/${slug}${qs ? `?${qs}` : ''}`
}

/**
 * multimedia que la IA puede pedir de una propiedad: SOLO la selección de la inmobiliaria
 * (o la portada) — `images`/`videos` en su orden, `media_selected` y el total enviable.
 */
export function botMediaFields(
  media: { items: BotMediaItem[]; selected: boolean },
  abs: (urls: string[]) => string[],
) {
  const of = (type: BotMediaItem['type']) =>
    abs(media.items.filter((i) => i.type === type).map((i) => i.url))
  return {
    images: of('image'),
    videos: of('video'),
    media_selected: media.selected,
    media_total: media.items.length,
  }
}

export function registerPropertyRoutes(r: BotRouter, { deps, run, abs }: BotRouteContext) {
  // B.1
  r.post('/search-properties', async (c) => {
    const body = parse(s.searchPropertiesSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const f = body.filters
    const args = sql`${body.tenant_id}::uuid, ${f.operation_type ?? null}::text, ${f.property_type ?? null}::text,
      ${f.price_max ?? null}::numeric, ${f.price_min ?? null}::numeric, ${f.bedrooms_min ?? null}::int,
      ${f.city ?? null}::text, ${f.zone ?? null}::text`
    // texto libre (número, conjunto, título): solo palabras [a-z0-9] y como parámetro.
    const text = searchTerms(f.text).join(' ') || null
    const { rows, total, slug, showPrices } = await run(body.tenant_id, async (tx) => {
      const [t] = await tx
        .select({ slug: tenants.slug, publicSettings: tenants.publicSettings })
        .from(tenants)
        .where(eq(tenants.id, body.tenant_id))
      const rows = await tx.execute<PropertySqlRow>(
        sql`select * from public.search_properties_flexible(${args}, ${body.limit}::int, ${body.offset}::int, ${text}::text)`,
      )
      const [count] = await tx.execute<{ n: string }>(
        sql`select public.search_properties_flexible_count(${args}, ${text}::text) as n`,
      )
      // Solo fotos/videos ya procesados (o heredados): nunca un video a medio convertir.
      const usable = await usableMediaUrls(
        tx,
        body.tenant_id,
        [...rows].flatMap((p) => [...(p.images ?? []), ...(p.videos ?? [])]),
      )
      // Con ubicación aproximada, sin dirección (salvo visita confirmada de ESTE lead).
      const locations = await propertyLocations(
        tx,
        body.tenant_id,
        [...rows].map((p) => p.id),
        c.var.bot.turn?.leadId ?? null,
      )
      return {
        rows: [...rows].map((p) => ({
          ...p,
          // solo lo que la inmobiliaria eligió para el asistente (o la portada, sin selección).
          media: assistantSendable(
            {
              images: p.images ?? [],
              videos: p.videos ?? [],
              assistantMedia: p.assistant_media ?? [],
            },
            usable,
          ),
          location: locations.get(p.id),
        })),
        total: Number(count?.n ?? 0),
        slug: t?.slug ?? '',
        // Garantía N4: si la inmobiliaria oculta los precios en el portal, el asistente tampoco
        // los recibe en el listado (igual que en la ficha, `employee.ts`).
        showPrices: parseSettings(t?.publicSettings).show_prices,
      }
    })
    // criterios + total (sin texto libre) para el reporte de demanda insatisfecha.
    await recordAssistantSearch(deps, c.var.bot.turn, {
      tenantId: body.tenant_id,
      filters: f,
      offset: body.offset,
      total,
    })
    return c.json(
      ok({
        properties: rows.map((p) => ({
          id: p.id,
          title: p.title,
          property_type: p.property_type,
          operation_type: p.operation_type,
          price: showPrices ? num(p.price) : null,
          rent_price: showPrices ? num(p.rent_price) : null,
          currency: p.currency,
          address: p.location ? shareableAddress(p.location) : null,
          location_precision: p.location?.precision ?? 'approximate',
          location_label: approximateLabel(p.zone, p.city),
          city: p.city,
          zone: p.zone,
          bedrooms: roomCount(p.property_type, p.bedrooms),
          bathrooms: roomCount(p.property_type, num(p.bathrooms)),
          total_area: num(p.total_area),
          // (P10): lo que más se pregunta del listado («¿tiene balcón?», «¿parqueadero?»)
          // ya viene aquí: la IA no pide la ficha de cada uno para contestarlo.
          parking_spots: p.parking_spots,
          amenities: p.amenities,
          ...botMediaFields(p.media, abs),
          property_code: p.property_code,
          admin_fee: showPrices ? num(p.admin_fee) : null,
          is_featured: Boolean(p.is_featured),
        })),
        total,
        has_more: body.offset + rows.length < total,
        // «ver todos» en el portal con los mismos filtros (el listado muestra solo N).
        catalog_url: catalogSearchUrl(deps.env.PUBLIC_APP_URL, slug, { ...f, text }),
      }),
    )
  })

  // B.4
  r.post('/log-property-views', async (c) => {
    const body = parse(s.logPropertyViewsSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    assertTurnLead(c.var.bot, { leadId: body.lead_id })
    const count = await run(body.tenant_id, async (tx) => {
      const [lead] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.id, body.lead_id), eq(leads.tenantId, body.tenant_id)))
      if (!lead) throw errors.notFound('Lead')
      const valid = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(
          and(eq(properties.tenantId, body.tenant_id), inArray(properties.id, body.property_ids)),
        )
      if (valid.length === 0) return 0
      const inserted = await tx
        .insert(leadPropertyViews)
        .values(
          valid.map((p) => ({
            tenantId: body.tenant_id,
            leadId: lead.id,
            propertyId: p.id,
            source: body.source,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: leadPropertyViews.propertyId })
      // lo que el asistente MUESTRA ya no suma a `view_count` (= visitas al portal): queda
      // solo en `lead_property_views` (una fila por lead) y el panel lo cuenta aparte
      // (`assistantShownCount`). Antes una prueba por WhatsApp aparecía como «vista nueva».
      return inserted.length
    })
    return c.json(ok({ count }), 201)
  })
}
