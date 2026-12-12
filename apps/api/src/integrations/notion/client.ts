import type { NOTION_COLUMN_TYPES, NotionColumn } from '@inmobiliaria/contracts'
import { Client } from '@notionhq/client'
import { boundedFetch, type HttpFetch } from '../http'

/*
 * Notion: páginas en dos bases relacionadas — "Portafolio de Propiedades" y "Propietarios" —
 * con nombres de columnas configurables por tenant
 * (`integration_settings.notion.config.property_map` / `owner_map`). la sincronización
 * (`modules/external-sync`) crea, actualiza y archiva (papelera de Notion) esas páginas.
 * Las bases deben estar compartidas con la integración y tener las columnas del mapeo
 * (por defecto las de `DEFAULT_PROPERTY_MAP` / `DEFAULT_OWNER_MAP`).
 */

/** Tipos de columna y columna mapeada: contrato único en packages/contracts (integrations.ts). */
export type NotionPropType = (typeof NOTION_COLUMN_TYPES)[number]
export type { NotionColumn }

/** Campo interno → columna de Notion. */
export type NotionMap = Record<string, NotionColumn>

export const DEFAULT_PROPERTY_MAP: NotionMap = {
  title: { name: 'Nombre', type: 'title' },
  code: { name: 'Código', type: 'rich_text' },
  status: { name: 'Estado', type: 'select' },
  operation: { name: 'Operación', type: 'select' },
  property_type: { name: 'Tipo', type: 'select' },
  price: { name: 'Precio', type: 'number' },
  city: { name: 'Ciudad', type: 'rich_text' },
  zone: { name: 'Zona', type: 'rich_text' },
  address: { name: 'Dirección', type: 'rich_text' },
  bedrooms: { name: 'Habitaciones', type: 'number' },
  bathrooms: { name: 'Baños', type: 'number' },
  area: { name: 'Área m²', type: 'number' },
  wasi_url: { name: 'Wasi', type: 'url' },
}

export const DEFAULT_OWNER_MAP: NotionMap = {
  name: { name: 'Nombre', type: 'title' },
  phone: { name: 'Teléfono', type: 'phone_number' },
  email: { name: 'Correo', type: 'email' },
}

/** Respuesta máxima de Notion (SEC-50): una página o un usuario ocupan pocos KB. */
const NOTION_MAX_RESPONSE_BYTES = 1024 * 1024

/** Columna de relación (en la base de propiedades) hacia el propietario, por defecto. */
export const DEFAULT_RELATION_PROPERTY = 'Propietario'

export interface NotionConfig {
  token: string
  propertiesDatabaseId: string
  ownersDatabaseId: string
  propertyMap?: NotionMap
  ownerMap?: NotionMap
  /** Columna de relación (en la base de propiedades) hacia el propietario. */
  relationProperty?: string
}

export type NotionValues = Record<string, string | number | boolean | null>
export interface NotionPage {
  id: string
  url: string
}

export interface NotionClient {
  createOwner(values: NotionValues): Promise<NotionPage>
  updateOwner(pageId: string, values: NotionValues): Promise<void>
  createProperty(
    values: NotionValues,
    ownerPageId: string | null,
    photos: string[],
  ): Promise<NotionPage>
  /** Actualiza las columnas; `ownerPageId: null` quita la relación con el propietario. */
  updateProperty(pageId: string, values: NotionValues, ownerPageId: string | null): Promise<void>
  /** Manda la página a la papelera de Notion (recuperable desde Notion). */
  archivePage(pageId: string): Promise<void>
  ping(): Promise<void>
}

type PropValue = Record<string, unknown>

function toProp(col: NotionColumn, value: string | number | boolean | null): PropValue | null {
  if (value === null || value === undefined || value === '') return null
  const text = String(value).slice(0, 2000)
  switch (col.type) {
    case 'title':
      return { title: [{ type: 'text', text: { content: text } }] }
    case 'rich_text':
      return { rich_text: [{ type: 'text', text: { content: text } }] }
    case 'number': {
      const n = Number(value)
      return Number.isFinite(n) ? { number: n } : null
    }
    case 'select':
      return { select: { name: text.slice(0, 100) } }
    case 'url':
      return { url: text }
    case 'phone_number':
      return { phone_number: text }
    case 'email':
      return { email: text }
    case 'checkbox':
      return { checkbox: Boolean(value) }
    case 'date':
      return { date: { start: text } }
  }
}

/** Vacío al actualizar: borra el valor de la columna (al crear, se omite). */
function emptyProp(col: NotionColumn): PropValue | null {
  switch (col.type) {
    case 'title':
      return null
    case 'rich_text':
      return { rich_text: [] }
    case 'number':
      return { number: null }
    case 'select':
      return { select: null }
    case 'url':
      return { url: null }
    case 'phone_number':
      return { phone_number: null }
    case 'email':
      return { email: null }
    case 'checkbox':
      return { checkbox: false }
    case 'date':
      return { date: null }
  }
}

export function buildNotionProperties(
  map: NotionMap,
  values: NotionValues,
  opts: { clearMissing?: boolean } = {},
): Record<string, PropValue> {
  const out: Record<string, PropValue> = {}
  for (const [field, col] of Object.entries(map)) {
    const v = toProp(col, values[field] ?? null) ?? (opts.clearMissing ? emptyProp(col) : null)
    if (v) out[col.name] = v
  }
  return out
}

export function createNotionClient(cfg: NotionConfig, fetchFn?: HttpFetch): NotionClient {
  // SEC-50: host fijo (api.notion.com) sin seguir redirecciones y con la respuesta acotada.
  const bounded = boundedFetch(
    fetchFn ?? ((input, init) => fetch(input, init)),
    'Notion',
    NOTION_MAX_RESPONSE_BYTES,
  )
  const notion = new Client({
    auth: cfg.token,
    timeoutMs: 30_000,
    fetch: bounded as unknown as typeof fetch,
  })
  const propertyMap = cfg.propertyMap ?? DEFAULT_PROPERTY_MAP
  const ownerMap = cfg.ownerMap ?? DEFAULT_OWNER_MAP
  const relation = cfg.relationProperty ?? DEFAULT_RELATION_PROPERTY
  type Props = Parameters<typeof notion.pages.create>[0]['properties']

  const create = async (
    databaseId: string,
    properties: Record<string, PropValue>,
    photos: string[] = [],
  ): Promise<NotionPage> => {
    const page = (await notion.pages.create({
      parent: { database_id: databaseId },
      properties: properties as Props,
      children: photos.slice(0, 50).map((url) => ({
        object: 'block' as const,
        type: 'image' as const,
        image: { type: 'external' as const, external: { url } },
      })),
    })) as { id: string; url?: string }
    return { id: page.id, url: page.url ?? `https://www.notion.so/${page.id.replaceAll('-', '')}` }
  }

  const update = async (pageId: string, properties: Record<string, PropValue>) => {
    await notion.pages.update({ page_id: pageId, properties: properties as Props })
  }

  return {
    createOwner: (values) => create(cfg.ownersDatabaseId, buildNotionProperties(ownerMap, values)),

    updateOwner: (pageId, values) =>
      update(pageId, buildNotionProperties(ownerMap, values, { clearMissing: true })),

    createProperty: (values, ownerPageId, photos) => {
      const props = buildNotionProperties(propertyMap, values)
      if (ownerPageId) props[relation] = { relation: [{ id: ownerPageId }] }
      return create(cfg.propertiesDatabaseId, props, photos)
    },

    updateProperty: (pageId, values, ownerPageId) => {
      const props = buildNotionProperties(propertyMap, values, { clearMissing: true })
      props[relation] = { relation: ownerPageId ? [{ id: ownerPageId }] : [] }
      return update(pageId, props)
    },

    async archivePage(pageId) {
      await notion.pages.update({ page_id: pageId, in_trash: true })
    },

    async ping() {
      await notion.users.me({})
    },
  }
}
