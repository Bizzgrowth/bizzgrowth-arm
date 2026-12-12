import {
  type AssistantVoiceConfig,
  type AssistantVoiceState,
  assistantVoiceConfigSchema,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { assistantVoice } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { effectiveIntegration } from '../integrations/service'
import { botCtx } from '../messaging/store'

/*
 * Ajustes de la voz del Empleado IA (`assistant_voice`) y estado del conector ElevenLabs.
 * Se leen en cada turno (sin caché): un cambio en el panel aplica en el siguiente mensaje.
 */

type Deps = Pick<AppDeps, 'data' | 'env' | 'cipher' | 'integrations'>

export const parseVoiceConfig = (raw: unknown): AssistantVoiceConfig => {
  const r = assistantVoiceConfigSchema.safeParse(raw ?? {})
  return r.success ? r.data : assistantVoiceConfigSchema.parse({})
}

/** Ajustes del tenant con el contexto del Empleado IA (pipeline). */
export async function loadVoiceConfig(deps: Deps, tenantId: string) {
  const [row] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx.select().from(assistantVoice).where(eq(assistantVoice.tenantId, tenantId)),
  )
  return { config: parseVoiceConfig(row?.config), lastAlertOn: row?.lastFailureAlertOn ?? null }
}

/** Clave de ElevenLabs efectiva (solo la del cliente) o null si no hay / está apagada. */
export async function elevenLabsKey(deps: Deps, tenantId: string): Promise<string | null> {
  const eff = await effectiveIntegration(deps, tenantId, 'elevenlabs')
  return eff.configured && eff.source === 'tenant' ? (eff.secrets.api_key ?? null) : null
}

export async function getVoiceState(deps: Deps, scope: Scope): Promise<AssistantVoiceState> {
  const tenantId = scope.auth.tenant.id
  const [row] = await scope.db.read((tx: Tx) =>
    tx.select().from(assistantVoice).where(eq(assistantVoice.tenantId, tenantId)),
  )
  const eff = await effectiveIntegration(deps, tenantId, 'elevenlabs')
  const last4 = (eff.config as { key_last4?: unknown }).key_last4
  return {
    config: parseVoiceConfig(row?.config),
    connected: eff.configured && eff.source === 'tenant',
    keyLast4: typeof last4 === 'string' && eff.configured ? last4 : null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

export async function putVoiceConfig(
  deps: Deps,
  scope: Scope,
  input: AssistantVoiceConfig,
): Promise<AssistantVoiceState> {
  const tenantId = scope.auth.tenant.id
  if (input.enabled && input.voices.length === 0) {
    throw errors.validation('Elige al menos una voz para activar las respuestas por voz', [
      { path: ['voices'], message: 'Elige al menos una voz' },
    ])
  }
  const unique = new Set(input.voices.map((v) => v.voice_id))
  if (unique.size !== input.voices.length) {
    throw errors.validation('Hay voces repetidas en el grupo', [
      { path: ['voices'], message: 'Voces repetidas' },
    ])
  }
  await scope.db.run(async (tx) => {
    const [current] = await tx
      .select({ id: assistantVoice.id })
      .from(assistantVoice)
      .where(eq(assistantVoice.tenantId, tenantId))
    if (current) {
      await tx
        .update(assistantVoice)
        .set({ config: input })
        .where(eq(assistantVoice.id, current.id))
    } else {
      await tx.insert(assistantVoice).values({ tenantId, config: input })
    }
    await audit(tx, scope, {
      action: 'assistant.voice_updated',
      entity: 'assistant_voice',
      entityId: tenantId,
      diff: {
        enabled: input.enabled,
        trigger: input.trigger,
        assignment: input.assignment,
        voices: input.voices.length,
      },
    })
  })
  return getVoiceState(deps, scope)
}
