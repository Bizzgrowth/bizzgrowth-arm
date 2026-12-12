import {
  type GenerateBotPromptInput,
  LOGO_MAX_BYTES,
  LOGO_MIME_TYPES,
  mfaRequiredForRole,
  publicContactOf,
  publicSettingsSchema,
  type Tenant,
  type TenantLogoResult,
  type TenantUpdateInput,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import type { AppDeps } from '../../context'
import { matchesSignature, type StorageService } from '../../integrations/storage'
import { audit, shallowDiff } from '../../lib/audit'
import { type EditableImageForm, obsoleteUrls, storeEditableImage } from '../../lib/editable-image'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { sanitizeSvg } from '../../lib/svg-sanitizer'
import { zodIssues } from '../../middleware/validate'
import { isRecord, readPublicSettings, readSettings, toTenant } from './mappers'
import * as repo from './repo'

/*
 * Configuración del tenant (`/v1/tenant`). Lectura: cualquier rol. Escritura: admin
 * (`settings:manage`, y RLS solo deja a admins actualizar `tenants`).
 * `settings`/`publicSettings` se FUSIONAN con lo guardado y se validan completos; las claves
 * desconocidas que ya existan en el documento se conservan (otros módulos pueden usarlas).
 */

export type SettingsDeps = Pick<AppDeps, 'env' | 'storage'>

const NOT_FOUND = 'Inmobiliaria'

export async function getTenant(deps: SettingsDeps, scope: Scope): Promise<Tenant> {
  const row = await scope.db.read((tx) => repo.findById(tx, scope.auth.tenant.id))
  if (!row) throw errors.notFound(NOT_FOUND)
  return toTenant(row, deps.env.PUBLIC_APP_URL)
}

/** Un logo puesto a mano solo puede ser https o un archivo del propio tenant / placeholder. */
function assertLogoUrl(storage: StorageService, tenantId: string, url: string) {
  if (/^https:\/\/[^\s]+$/i.test(url)) return
  const key = storage.keyFromUrl(url)
  if (key && (key.startsWith(`${tenantId}/`) || key.startsWith('placeholder/'))) return
  throw errors.validation('URL de logo no válida', [
    { path: ['logoUrl'], message: 'Usa una URL https o sube el logo como archivo' },
  ])
}

/**
 * 2FA obligatoria por inmobiliaria: quien la activa para su propio rol debe tenerla ya
 * configurada; si no, la sesión con la que la activa quedaría bloqueada en el acto. Con API
 * key no aplica (nunca es admin y `settings:manage` no está en la API pública).
 */
function assertMfaPolicyChange(scope: Scope, input: TenantUpdateInput) {
  const policy = input.settings?.mfa_required_for
  if (!policy || scope.auth.apiKey || scope.auth.twoFactorEnabled) return
  if (mfaRequiredForRole(scope.auth.role, policy, 'none')) {
    throw errors.validation('Activa primero tu verificación en dos pasos', [
      {
        path: ['settings', 'mfa_required_for'],
        message:
          'Para exigirla a tu rol, primero actívala en tu cuenta (Mi cuenta › Seguridad › Verificación en dos pasos)',
      },
    ])
  }
}

/**
 * Valida el documento YA fusionado (p. ej. `end > start` del horario cuando el parche solo trae
 * una hora). Los errores apuntan al campo del cuerpo (`settings.working_hours…`).
 */
function parseMerged<T>(schema: z.ZodType<T>, root: string, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw errors.validation(
    'Datos inválidos',
    zodIssues(parsed.error).map((i) => ({ ...i, path: [root, ...i.path] })),
  )
}

export async function updateTenant(
  deps: SettingsDeps,
  scope: Scope,
  input: TenantUpdateInput,
): Promise<Tenant> {
  const tenantId = scope.auth.tenant.id
  if (input.logoUrl) assertLogoUrl(deps.storage, tenantId, input.logoUrl)
  assertMfaPolicyChange(scope, input)
  const { row, obsolete } = await scope.db.run(async (tx) => {
    const before = await repo.findForUpdate(tx, tenantId)
    if (!before) throw errors.notFound(NOT_FOUND)
    const values: Parameters<typeof repo.update>[2] = {}
    const diff: Record<string, unknown> = {}

    if (input.name !== undefined) values.name = input.name
    if (input.slug !== undefined) values.slug = input.slug
    if (input.logoUrl !== undefined && input.logoUrl !== before.logoUrl) {
      // Logo puesto a mano (URL): ya no hay original ni encuadre que reajustar.
      values.logoUrl = input.logoUrl
      values.logoSourceUrl = null
      values.logoCrop = null
    }
    // `botPrompt` y `settings.bot_greeting` ya no llegan aquí (el contrato los rechaza con
    // 400): se editan en el módulo Asistente, versionados (`/v1/assistant`).
    Object.assign(
      diff,
      shallowDiff(
        before,
        { ...before, ...values },
        ['name', 'slug', 'logoUrl'].filter((k) => k in values),
      ),
    )

    if (input.settings) {
      const current = readSettings(before.settings)
      const patch = input.settings
      const merged = parseMerged(tenantSettingsSchema, 'settings', {
        ...current,
        ...patch,
        // Sub-documentos: también se fusionan (el parche no trae defaults; ver patchSchemaOf).
        working_hours: { ...current.working_hours, ...(patch.working_hours ?? {}) },
        notifications: { ...current.notifications, ...(patch.notifications ?? {}) },
        inbox: { ...current.inbox, ...(patch.inbox ?? {}) },
        whatsapp_reception: {
          ...current.whatsapp_reception,
          ...(patch.whatsapp_reception ?? {}),
        },
      })
      const raw = isRecord(before.settings) ? before.settings : {}
      values.settings = { ...raw, ...merged }
      diff.settings = shallowDiff(current, merged, Object.keys(patch))
    }
    if (input.publicSettings) {
      const current = readPublicSettings(before.publicSettings)
      const patch = input.publicSettings
      const merged = parseMerged(publicSettingsSchema, 'publicSettings', {
        ...current,
        ...patch,
        social: { ...current.social, ...(patch.social ?? {}) },
      })
      // el contacto público es obligatorio; no se puede dejar sin ningún número válido.
      const touchesContact = 'whatsapp_contact' in patch || 'contact_phone' in patch
      if (touchesContact && !publicContactOf(merged)) {
        throw errors.validation('Indica un WhatsApp o un teléfono de contacto', [
          {
            path: ['publicSettings', 'whatsapp_contact'],
            message: 'El número de contacto es obligatorio',
          },
        ])
      }
      const raw = isRecord(before.publicSettings) ? before.publicSettings : {}
      values.publicSettings = { ...raw, ...merged }
      diff.publicSettings = shallowDiff(current, merged, Object.keys(patch))
    }

    const after = await repo.update(tx, tenantId, values)
    if (!after) throw errors.forbidden()
    await audit(tx, scope, { action: 'tenant.updated', entity: 'tenant', entityId: tenantId, diff })
    return {
      row: after,
      obsolete: obsoleteUrls(
        [before.logoUrl, before.logoSourceUrl],
        [after.logoUrl, after.logoSourceUrl],
      ),
    }
  })
  for (const url of obsolete) await removeOwnFile(deps.storage, scope, url)
  return toTenant(row, deps.env.PUBLIC_APP_URL)
}

/** Borra un archivo SOLO si es del propio tenant (después de confirmar la transacción). */
async function removeOwnFile(storage: StorageService, scope: Scope, url: string | null) {
  if (!url) return
  const key = storage.keyFromUrl(url)
  if (!key?.startsWith(`${scope.auth.tenant.id}/`)) return
  try {
    await storage.delete(key)
  } catch (err) {
    scope.log.warn({ err, key }, 'no se pudo borrar un archivo anterior del logo')
  }
}

const LOGO_SOURCE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'] as const

/**
 * Contenido del logo: raster con su firma real; SVG reconstruido con lista blanca (SEC-23,
 * `lib/svg-sanitizer.ts`): se guarda el SVG reescrito, nunca el archivo subido.
 */
const logoContent = (bytes: Uint8Array, mime: string): Uint8Array | null => {
  if (mime === 'image/svg+xml') return sanitizeSvg(bytes)
  return matchesSignature(bytes, mime) ? bytes : null
}

/**
 * Sube el logo (jpg/png/webp/svg ≤ 2 MB). Con el editor llegan también el original (`source`)
 * y el encuadre (`crop`) para poder reajustarlo después; con solo `crop`, se re-encuadra el
 * original ya guardado. Borra los archivos anteriores que dejen de usarse.
 */
export async function uploadLogo(
  deps: SettingsDeps,
  scope: Scope,
  input: EditableImageForm,
): Promise<TenantLogoResult> {
  const tenantId = scope.auth.tenant.id
  const current = await scope.db.read((tx) => repo.findById(tx, tenantId))
  if (!current) throw errors.notFound(NOT_FOUND)
  const stored = await storeEditableImage(
    deps.storage,
    `${tenantId}/branding/logo`,
    input,
    {
      file: {
        mimes: LOGO_MIME_TYPES,
        maxBytes: LOGO_MAX_BYTES,
        label: 'El logo',
        sanitize: logoContent,
      },
      source: {
        mimes: LOGO_SOURCE_MIME_TYPES,
        label: 'El original del logo',
        sanitize: logoContent,
      },
    },
    current.logoSourceUrl,
  )
  let obsolete: string[]
  try {
    obsolete = await scope.db.run(async (tx) => {
      const before = await repo.findForUpdate(tx, tenantId)
      if (!before) throw errors.notFound(NOT_FOUND)
      const after = await repo.update(tx, tenantId, {
        logoUrl: stored.url,
        logoSourceUrl: stored.sourceUrl,
        logoCrop: stored.crop,
      })
      if (!after) throw errors.forbidden()
      await audit(tx, scope, {
        action: 'tenant.logo_updated',
        entity: 'tenant',
        entityId: tenantId,
        diff: {
          from: before.logoUrl,
          to: stored.url,
          reframed: !input.source && Boolean(input.crop),
        },
      })
      return obsoleteUrls([before.logoUrl, before.logoSourceUrl], [stored.url, stored.sourceUrl])
    })
  } catch (err) {
    await Promise.all(stored.uploadedKeys.map((k) => deps.storage.delete(k).catch(() => undefined)))
    throw err
  }
  for (const url of obsolete) await removeOwnFile(deps.storage, scope, url)
  return { logoUrl: stored.url, logoSourceUrl: stored.sourceUrl, logoCrop: stored.crop }
}

/** Quita el logo y su original (y borra los archivos si eran del tenant). */
export async function deleteLogo(deps: SettingsDeps, scope: Scope): Promise<Tenant> {
  const tenantId = scope.auth.tenant.id
  const { row, obsolete } = await scope.db.run(async (tx) => {
    const before = await repo.findForUpdate(tx, tenantId)
    if (!before) throw errors.notFound(NOT_FOUND)
    const after = await repo.update(tx, tenantId, {
      logoUrl: null,
      logoSourceUrl: null,
      logoCrop: null,
    })
    if (!after) throw errors.forbidden()
    if (before.logoUrl) {
      await audit(tx, scope, {
        action: 'tenant.logo_deleted',
        entity: 'tenant',
        entityId: tenantId,
        diff: { from: before.logoUrl },
      })
    }
    return { row: after, obsolete: obsoleteUrls([before.logoUrl, before.logoSourceUrl], []) }
  })
  for (const url of obsolete) await removeOwnFile(deps.storage, scope, url)
  return toTenant(row, deps.env.PUBLIC_APP_URL)
}

const AI_TIMEOUT_MS = 60_000

/**
 * Genera un `bot_prompt` con el servicio de IA (`POST /generate-bot-prompt`). NO lo guarda:
 * el admin lo revisa en el nodo Reglas del módulo Asistente («Instrucciones adicionales») y lo
 * guarda en el borrador. Sin IA configurada → 503.
 */
export async function generateBotPrompt(
  deps: Pick<AppDeps, 'env'>,
  scope: Scope,
  input: GenerateBotPromptInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ botPrompt: string }> {
  const url = `${deps.env.AI_SERVICE_URL.replace(/\/+$/, '')}/generate-bot-prompt`
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': deps.env.AI_INTERNAL_TOKEN,
      },
      body: JSON.stringify({ text: input.text, tenant_name: scope.auth.tenant.name }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    })
  } catch (err) {
    scope.log.warn({ err }, 'servicio de IA no disponible (bot-prompt)')
    throw new AppError(503, 'SERVICE_UNAVAILABLE', 'El servicio de IA no está disponible')
  }
  const body = (await res.json().catch(() => null)) as {
    success?: boolean
    data?: { bot_prompt?: unknown }
    error?: { code?: string }
  } | null
  if (res.status === 503 && body?.error?.code === 'AI_NOT_CONFIGURED') {
    throw errors.notConfigured('El servicio de IA')
  }
  const prompt = body?.data?.bot_prompt
  if (!res.ok || body?.success !== true || typeof prompt !== 'string' || !prompt.trim()) {
    scope.log.warn({ status: res.status }, 'respuesta inválida del servicio de IA (bot-prompt)')
    throw new AppError(502, 'UPSTREAM_ERROR', 'No se pudo generar el prompt. Intenta de nuevo')
  }
  return { botPrompt: prompt.trim() }
}
