import {
  type PublicSettings,
  publicSettingsSchema,
  type Tenant,
  type TenantPlan,
  type TenantSettings,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import { readCrop } from '../../lib/editable-image'
import type { TenantRow } from './repo'

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Lee un documento JSON guardado con su esquema SIN romper si tiene datos viejos o inválidos:
 * cada clave inválida cae a su valor por defecto (todas las claves tienen default).
 */
export function tolerantParse<S extends z.ZodObject>(schema: S, raw: unknown): z.output<S> {
  const full = schema.safeParse(isRecord(raw) ? raw : {})
  if (full.success) return full.data
  const src = isRecord(raw) ? raw : {}
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(schema.shape) as [string, z.ZodType][]) {
    const r = field.safeParse(src[key])
    out[key] = r.success ? r.data : field.safeParse(undefined).data
  }
  return schema.parse(out)
}

export const readSettings = (raw: unknown): TenantSettings =>
  tolerantParse(tenantSettingsSchema, raw)
export const readPublicSettings = (raw: unknown): PublicSettings =>
  tolerantParse(publicSettingsSchema, raw)

export function toTenant(r: TenantRow, publicAppUrl: string): Tenant {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    logoUrl: r.logoUrl,
    logoSourceUrl: r.logoSourceUrl,
    logoCrop: readCrop(r.logoCrop),
    plan: r.plan as TenantPlan,
    botPrompt: r.botPrompt,
    settings: readSettings(r.settings),
    publicSettings: readPublicSettings(r.publicSettings),
    publicCatalogUrl: `${publicAppUrl.replace(/\/+$/, '')}/p/${r.slug}`,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}
