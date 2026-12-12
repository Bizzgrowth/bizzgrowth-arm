import {
  INTEGRATION_KINDS,
  INTEGRATION_LABELS,
  type IntegrationKind,
  type IntegrationStatus,
  type IntegrationTestResult,
  integrationSchemas,
  isAllowedWasiApiUrl,
  WASI_DEFAULT_API_URL,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { integrationSettings } from '../../db/schema'
import { createElevenLabsClient, ElevenLabsError } from '../../integrations/elevenlabs/client'
import { errorMessage, requestJson } from '../../integrations/http'
import { createNotionClient, type NotionMap } from '../../integrations/notion/client'
import { createWasiClient } from '../../integrations/wasi/client'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { targetPolicyFromEnv } from '../webhooks-out/ssrf'
import { missingFor, notReadyMessage } from './readiness'
import { resolveSmtpTarget, smtpNet, UnsafeSmtpTargetError } from './smtp-guard'

/*
 * Integraciones por tenant (`integration_settings`). `config` visible; `secrets` cifrados con
 * AES-256-GCM (AAD `${tenantId}:integration:${kind}`) y NUNCA devueltos (solo `secretsSet`).
 * Si el tenant no configura una integración se usa la del servidor (`source: 'env'`).
 * Esquemas de `config`/`secrets`: únicos en packages/contracts (integrations.ts).
 */

export const configSchemas: Record<IntegrationKind, z.ZodType> = {
  wasi: integrationSchemas.wasi.config,
  notion: integrationSchemas.notion.config,
  stripe: integrationSchemas.stripe.config,
  email: integrationSchemas.email.config,
  twilio: integrationSchemas.twilio.config,
  meta_app: integrationSchemas.meta_app.config,
  elevenlabs: integrationSchemas.elevenlabs.config,
}

export const aadFor = (tenantId: string, kind: IntegrationKind) => `${tenantId}:integration:${kind}`

type Row = typeof integrationSettings.$inferSelect
type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data'>

export interface EffectiveIntegration {
  kind: IntegrationKind
  enabled: boolean
  config: Record<string, unknown>
  secrets: Record<string, string>
  source: 'tenant' | 'env' | 'none'
  configured: boolean
}

function decryptSecrets(
  deps: Pick<AppDeps, 'cipher'>,
  row: Row | undefined,
): Record<string, string> {
  if (!row?.secretsEncrypted) return {}
  try {
    return deps.cipher.decryptJson<Record<string, string>>(
      row.secretsEncrypted,
      aadFor(row.tenantId, row.kind as IntegrationKind),
    )
  } catch {
    return {}
  }
}

/** ¿Tiene lo necesario para usarse? (qué falta: `readiness.ts`) */
const complete = (
  kind: IntegrationKind,
  config: Record<string, unknown>,
  secrets: Record<string, string>,
): boolean => missingFor(kind, config, secrets).length === 0

/** Configuración global del servidor para cada tipo (respaldo). */
function fromEnv(
  env: AppDeps['env'],
  kind: IntegrationKind,
): { config: Record<string, unknown>; secrets: Record<string, string> } | null {
  const pick = (c: Record<string, unknown>, s: Record<string, string | undefined>) => {
    const secrets = Object.fromEntries(Object.entries(s).filter(([, v]) => v)) as Record<
      string,
      string
    >
    return complete(kind, c, secrets) ? { config: c, secrets } : null
  }
  switch (kind) {
    case 'wasi':
      return pick(
        { api_url: env.WASI_API_URL ?? 'https://api.wasi.co/v1', id_company: env.WASI_ID_COMPANY },
        { token: env.WASI_TOKEN },
      )
    case 'notion':
      return pick(
        { database_id: env.NOTION_DATABASE_ID, owners_database_id: env.NOTION_OWNERS_DATABASE_ID },
        { token: env.NOTION_TOKEN },
      )
    case 'stripe':
      return pick(
        {},
        { secret_key: env.STRIPE_SECRET_KEY, webhook_secret: env.STRIPE_WEBHOOK_SECRET },
      )
    case 'email':
      return pick(
        {
          host: env.SMTP_HOST,
          port: env.SMTP_PORT ?? 587,
          secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
          user: env.SMTP_USER,
          from: env.SMTP_FROM ?? 'Bizzgrowth ARM',
        },
        { pass: env.SMTP_PASS },
      )
    case 'twilio':
      return pick({ account_sid: env.TWILIO_ACCOUNT_SID }, { auth_token: env.TWILIO_AUTH_TOKEN })
    case 'meta_app':
      return pick(
        { app_id: env.META_APP_ID, graph_version: env.META_GRAPH_VERSION },
        { app_secret: env.META_APP_SECRET },
      )
    // la voz es solo con la clave del cliente (no hay clave global del servidor).
    case 'elevenlabs':
      return null
  }
}

function effectiveFrom(
  deps: Deps,
  kind: IntegrationKind,
  row: Row | undefined,
): EffectiveIntegration {
  const secrets = decryptSecrets(deps, row)
  const config = (row?.config ?? {}) as Record<string, unknown>
  if (row?.enabled && complete(kind, config, secrets)) {
    return { kind, enabled: true, config, secrets, source: 'tenant', configured: true }
  }
  const env = fromEnv(deps.env, kind)
  if (env) return { kind, enabled: true, ...env, source: 'env', configured: true }
  return {
    kind,
    enabled: row?.enabled ?? false,
    config,
    secrets,
    source: row ? 'tenant' : 'none',
    configured: false,
  }
}

/** Configuración efectiva (uso interno: pruebas). Sistema, sin RLS. */
export async function effectiveIntegration(deps: Deps, tenantId: string, kind: IntegrationKind) {
  const [row] = await deps.data.withSystem((tx) =>
    tx
      .select()
      .from(integrationSettings)
      .where(and(eq(integrationSettings.tenantId, tenantId), eq(integrationSettings.kind, kind))),
  )
  return effectiveFrom(deps, kind, row)
}

function toStatus(deps: Deps, kind: IntegrationKind, row: Row | undefined): IntegrationStatus {
  const eff = effectiveFrom(deps, kind, row)
  return {
    kind,
    label: INTEGRATION_LABELS[kind],
    enabled: row?.enabled ?? eff.source === 'env',
    config: (row?.config ?? {}) as Record<string, unknown>,
    secretsSet: Object.keys(decryptSecrets(deps, row)).sort(),
    configured: eff.configured,
    source: eff.source,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

const rowsOf = (tx: Tx) => tx.select().from(integrationSettings)

export async function listIntegrations(deps: Deps, scope: Scope) {
  const rows = await scope.db.read(rowsOf)
  return {
    items: INTEGRATION_KINDS.map((k) =>
      toStatus(
        deps,
        k,
        rows.find((r) => r.kind === k),
      ),
    ),
  }
}

export async function getIntegration(deps: Deps, scope: Scope, kind: IntegrationKind) {
  const rows = await scope.db.read(rowsOf)
  return toStatus(
    deps,
    kind,
    rows.find((r) => r.kind === kind),
  )
}

export async function updateIntegration(
  deps: Deps,
  scope: Scope,
  kind: IntegrationKind,
  input: { enabled?: boolean; config?: unknown; secrets?: Record<string, string | null> },
) {
  const tenantId = scope.auth.tenant.id
  let config: Record<string, unknown> | undefined
  if (input.config !== undefined) {
    const parsed = configSchemas[kind].safeParse(input.config)
    if (!parsed.success) {
      // El primer motivo concreto (p. ej. "Puerto SMTP no permitido…") como mensaje principal.
      throw errors.validation(
        parsed.error.issues[0]?.message ?? 'Configuración inválida',
        parsed.error.issues.map((i) => ({
          path: ['config', ...i.path.map(String)],
          message: i.message,
        })),
      )
    }
    config = parsed.data as Record<string, unknown>
    if (kind === 'email') await assertSafeSmtpConfig(deps, config)
  }
  const allowedSecrets = Object.keys(integrationSchemas[kind].secrets.shape)
  const row = await scope.db.run(async (tx) => {
    const [current] = await tx
      .select()
      .from(integrationSettings)
      .where(eq(integrationSettings.kind, kind))
    const secrets = decryptSecrets(deps, current)
    for (const [k, v] of Object.entries(input.secrets ?? {})) {
      if (!allowedSecrets.includes(k)) continue
      if (v === null) delete secrets[k]
      else if (typeof v === 'string' && v.trim()) secrets[k] = v.trim()
    }
    // de la clave solo se conservan los últimos 4 caracteres, para mostrarla en el panel.
    const baseConfig = config ?? current?.config ?? {}
    const finalConfig =
      kind === 'elevenlabs'
        ? {
            ...(baseConfig as object),
            ...(secrets.api_key
              ? { key_last4: secrets.api_key.slice(-4) }
              : { key_last4: undefined }),
          }
        : baseConfig
    const values = {
      enabled: input.enabled ?? current?.enabled ?? false,
      config: finalConfig,
      secretsEncrypted: Object.keys(secrets).length
        ? deps.cipher.encryptJson(secrets, aadFor(tenantId, kind))
        : null,
      updatedAt: new Date(),
    }
    const [saved] = current
      ? await tx
          .update(integrationSettings)
          .set(values)
          .where(eq(integrationSettings.id, current.id))
          .returning()
      : await tx
          .insert(integrationSettings)
          .values({ tenantId, kind, ...values })
          .returning()
    await audit(tx, scope, {
      action: 'integration.updated',
      entity: 'integration',
      entityId: kind,
      diff: {
        enabled: values.enabled,
        configKeys: Object.keys(values.config as object),
        secretKeys: Object.keys(secrets),
      },
    })
    return saved
  })
  return toStatus(deps, kind, row)
}

export async function deleteIntegration(deps: Deps, scope: Scope, kind: IntegrationKind) {
  await scope.db.run(async (tx) => {
    await tx.delete(integrationSettings).where(eq(integrationSettings.kind, kind))
    await audit(tx, scope, { action: 'integration.deleted', entity: 'integration', entityId: kind })
  })
  return toStatus(deps, kind, undefined)
}

/** SMTP del tenant (SEC-18): puerto de correo y host público, también por DNS. */
async function assertSafeSmtpConfig(deps: Pick<AppDeps, 'env'>, config: Record<string, unknown>) {
  try {
    await resolveSmtpTarget(
      String(config.host ?? ''),
      Number(config.port ?? 587),
      targetPolicyFromEnv(deps.env),
    )
  } catch (err) {
    if (!(err instanceof UnsafeSmtpTargetError)) throw err
    throw errors.validation(err.message, [{ path: ['config', err.field], message: err.message }])
  }
}

const SMTP_FAILED =
  'No se pudo conectar con el servidor SMTP: revisa el servidor, el puerto, el cifrado y las credenciales'

/** Prueba de conexión real contra el proveedor (sin exponer secretos en el mensaje). */
export async function testIntegration(
  deps: Deps,
  scope: Scope,
  kind: IntegrationKind,
): Promise<IntegrationTestResult> {
  const eff = await effectiveIntegration(deps, scope.auth.tenant.id, kind)
  if (!eff.configured) {
    return { ok: false, message: notReadyMessage(kind, eff.source === 'none' ? null : eff) }
  }
  const f = deps.integrations.fetch
  const s = eff.secrets
  const c = eff.config
  try {
    switch (kind) {
      case 'stripe': {
        const acct = await requestJson<{ id?: string }>(
          f,
          'Stripe',
          'https://api.stripe.com/v1/account',
          {
            headers: { Authorization: `Bearer ${s.secret_key}` },
          },
        )
        return { ok: true, message: `Cuenta de Stripe ${acct.id ?? ''} accesible`.trim() }
      }
      case 'email': {
        const port = Number(c.port ?? 587)
        let host = String(c.host)
        let servername: string | undefined
        if (eff.source === 'tenant') {
          // Se vuelve a validar en cada prueba (el DNS pudo cambiar) y se conecta a la IP validada.
          try {
            const target = await resolveSmtpTarget(host, port, targetPolicyFromEnv(deps.env))
            host = target.address
            servername = target.servername
          } catch (err) {
            if (err instanceof UnsafeSmtpTargetError) return { ok: false, message: err.message }
            throw err
          }
        }
        const transport = smtpNet.createTransport({
          host,
          port,
          secure: Boolean(c.secure),
          auth: c.user ? { user: String(c.user), pass: s.pass ?? '' } : undefined,
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10_000,
          ...(servername ? { tls: { servername } } : {}),
        })
        try {
          await transport.verify()
        } catch {
          // Mensaje genérico: no distingue puerto cerrado, sin respuesta o credenciales malas.
          return { ok: false, message: SMTP_FAILED }
        } finally {
          transport.close()
        }
        return { ok: true, message: 'Servidor SMTP accesible' }
      }
      case 'meta_app': {
        const ver = String(c.graph_version ?? deps.env.META_GRAPH_VERSION)
        const token = `${c.app_id}|${s.app_secret}`
        await requestJson(
          f,
          'Meta',
          `https://graph.facebook.com/${ver}/${c.app_id}?fields=id,name&access_token=${encodeURIComponent(token)}`,
        )
        return { ok: true, message: 'App de Meta verificada' }
      }
      case 'twilio': {
        const basic = Buffer.from(`${c.account_sid}:${s.auth_token}`).toString('base64')
        await requestJson(
          f,
          'Twilio',
          `https://api.twilio.com/2010-04-01/Accounts/${c.account_sid}.json`,
          {
            headers: { Authorization: `Basic ${basic}` },
          },
        )
        return { ok: true, message: 'Cuenta de Twilio verificada' }
      }
      case 'wasi': {
        const apiUrl = String(c.api_url ?? WASI_DEFAULT_API_URL)
        if (eff.source === 'tenant' && !isAllowedWasiApiUrl(apiUrl)) {
          return { ok: false, message: 'URL de Wasi no permitida' }
        }
        await createWasiClient(
          {
            apiUrl,
            idCompany: String(c.id_company),
            token: s.token ?? '',
          },
          f,
        ).ping()
        return { ok: true, message: 'Credenciales de Wasi válidas' }
      }
      case 'elevenlabs': {
        const client = createElevenLabsClient(s.api_key ?? '', f)
        const plan = await client.subscription()
        const voices = await client.voices()
        return {
          ok: true,
          message: `ElevenLabs conectado: plan ${plan.tier}, ${plan.creditsLeft.toLocaleString('es-CO')} créditos disponibles y ${voices.length} voces`,
          voice: { plan, voices },
        }
      }
      case 'notion':
        await createNotionClient(
          {
            token: s.token ?? '',
            propertiesDatabaseId: String(c.database_id),
            ownersDatabaseId: String(c.owners_database_id),
            propertyMap: c.property_map as NotionMap | undefined,
          },
          f,
        ).ping()
        return { ok: true, message: 'Token de Notion válido' }
    }
  } catch (err) {
    // los errores de ElevenLabs ya vienen en lenguaje claro y sin detalles internos.
    if (err instanceof ElevenLabsError) return { ok: false, message: err.message }
    return { ok: false, message: `Falló la conexión: ${errorMessage(err)}` }
  }
}
