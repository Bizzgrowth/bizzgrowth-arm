import {
  COPILOT_VOICE_DEFAULTS,
  type CopilotVoiceInput,
  type CopilotVoiceMissing,
  type CopilotVoicePerson,
  type CopilotVoiceSecret,
  type CopilotVoiceState,
  type CopilotVoiceTest,
  isCopilotMemberRecognized,
  maskPhone,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { copilotMembers, copilotVoicePins, copilotVoiceSettings, tenants } from '../../db/schema'
import { VoiceAgentError } from '../../integrations/voice/types'
import { audit } from '../../lib/audit'
import type { Scope } from '../../lib/scope'
import { elevenLabsKey } from '../voice/config'
import { voiceAgentOf } from './hooks'
import { applyQrCallRejection } from './qr-calls'
import { newToolSecret, sealSecret, TOOL_SECRET_HEADER } from './secrets'
import { monthUsage, type VoiceSettingsRow } from './usage'

/*
 * Configuración › Notificaciones › Copiloto del equipo › «Llamadas de voz» (solo el admin,
 * `settings:manage`; RLS de la sesión). Una fila por inmobiliaria; la clave de ElevenLabs es la de
 * Integraciones (no se duplica). Todo cambio auditado, nunca con secretos (solo «puesto/quitado»).
 * Sin clave ni datos del agente las llamadas quedan apagadas y el panel dice qué falta.
 */

type Deps = Pick<AppDeps, 'data' | 'env' | 'cipher' | 'integrations' | 'logger'>

const hookUrls = (deps: Deps, id: string) => {
  const base = `${deps.env.API_PUBLIC_URL.replace(/\/+$/, '')}/webhooks/voice/elevenlabs/${id}`
  return { init: `${base}/init`, tools: `${base}/tools`, postCall: `${base}/post-call` }
}

const TEST_MESSAGES: Record<string, string> = {
  invalid_key: 'La clave de ElevenLabs no es válida: revísala en Configuración › Integraciones.',
  no_permission:
    'La clave de ElevenLabs no tiene permiso para leer agentes (ElevenAgents / Conversational AI).',
  agent_not_found: 'No encontré ese agente en tu cuenta de ElevenLabs: revisa el ID (agent_…).',
  unavailable: 'ElevenLabs no respondió: intenta de nuevo en un momento.',
}

async function rowOf(tx: Tx, tenantId: string) {
  const [row] = await tx
    .select()
    .from(copilotVoiceSettings)
    .where(eq(copilotVoiceSettings.tenantId, tenantId))
  return row ?? null
}

async function peopleOf(tx: Tx, now: Date): Promise<CopilotVoicePerson[]> {
  const [members, pins] = await Promise.all([
    tx.select().from(copilotMembers).orderBy(copilotMembers.name),
    tx.select().from(copilotVoicePins),
  ])
  const pinOf = new Map(pins.map((p) => [p.memberId, p]))
  return members.map((m) => {
    const pin = pinOf.get(m.id)
    const locked = pin?.lockedUntil && pin.lockedUntil > now ? pin.lockedUntil : null
    const recognized = isCopilotMemberRecognized({
      lid: m.lid,
      lastSeenAt: m.lastSeenAt?.toISOString() ?? null,
    })
    return {
      id: m.id,
      name: m.name,
      phone: m.phone ? maskPhone(m.phone) : null,
      canCall:
        m.status === 'authorized' && Boolean(m.phone) && recognized && (m.canQuery || m.canEdit),
      pin: locked ? 'locked' : pin ? 'set' : 'none',
      lockedUntil: locked?.toISOString() ?? null,
    }
  })
}

export async function getVoiceState(
  deps: Deps,
  scope: Scope,
  now: Date,
): Promise<CopilotVoiceState> {
  const tenantId = scope.auth.tenant.id
  const key = await elevenLabsKey(deps, tenantId)
  const keyLast4 = key ? key.slice(-4) : null
  return scope.db.read(async (tx) => {
    const row = await rowOf(tx, tenantId)
    const [t] = await tx
      .select({ on: tenants.copilotEnabled, settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
    const timezone =
      ((t?.settings as { timezone?: unknown } | null)?.timezone as string | undefined) ??
      'America/Bogota'
    const people = await peopleOf(tx, now)
    const usage = await monthUsage(tx, {
      tenantId,
      timezone,
      now,
      maxCallMinutes: row?.maxCallMinutes ?? COPILOT_VOICE_DEFAULTS.maxCallMinutes,
    })
    const missing: CopilotVoiceMissing[] = []
    if (!key) missing.push('elevenlabs_key')
    if (!row?.agentId) missing.push('agent_id')
    if (!row?.phoneNumberId) missing.push('phone_number_id')
    if (!row?.toolSecretEnc) missing.push('tool_secret')
    if (!row?.postCallSecretEnc) missing.push('post_call_secret')
    if (!t?.on) missing.push('copilot_off')
    if (!people.some((p) => p.canCall && p.pin !== 'none')) missing.push('no_pins')
    const enabled = row?.enabled ?? false
    return {
      enabled,
      agentId: row?.agentId ?? null,
      phoneNumberId: row?.phoneNumberId ?? null,
      displayNumber: row?.displayNumber ?? null,
      monthlyMinutes: row?.monthlyMinutes ?? COPILOT_VOICE_DEFAULTS.monthlyMinutes,
      maxCallMinutes: row?.maxCallMinutes ?? COPILOT_VOICE_DEFAULTS.maxCallMinutes,
      warnPercent: row?.warnPercent ?? COPILOT_VOICE_DEFAULTS.warnPercent,
      rejectQrCalls: row?.rejectQrCalls ?? true,
      elevenLabs: { connected: Boolean(key), keyLast4 },
      toolSecretSet: Boolean(row?.toolSecretEnc),
      postCallSecretSet: Boolean(row?.postCallSecretEnc),
      urls: row ? hookUrls(deps, row.id) : null,
      usage,
      ready: enabled && missing.length === 0,
      missing,
      lastTest:
        row?.lastTestAt && row.lastTestOk !== null
          ? {
              at: row.lastTestAt.toISOString(),
              ok: row.lastTestOk,
              message: row.lastTestMessage ?? '',
            }
          : null,
      people,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    }
  })
}

/** Crea la fila si no existe (con lo pedido) y la devuelve. */
async function ensureRow(
  tx: Tx,
  tenantId: string,
): Promise<{ row: VoiceSettingsRow; created: boolean }> {
  const found = await rowOf(tx, tenantId)
  if (found) return { row: found, created: false }
  const [row] = await tx.insert(copilotVoiceSettings).values({ tenantId }).returning()
  if (!row) throw new Error('copilot_voice_settings: no se pudo crear la fila')
  return { row, created: true }
}

export async function putVoiceSettings(
  deps: Deps,
  scope: Scope,
  input: CopilotVoiceInput,
  now: Date,
): Promise<CopilotVoiceState> {
  const tenantId = scope.auth.tenant.id
  const qrChanged = await scope.db.run(async (tx) => {
    const { row: before, created } = await ensureRow(tx, tenantId)
    const postCall =
      input.postCallSecret === undefined
        ? {}
        : {
            postCallSecretEnc: input.postCallSecret
              ? sealSecret(deps.cipher, tenantId, 'post_call', input.postCallSecret)
              : null,
          }
    await tx
      .update(copilotVoiceSettings)
      .set({
        enabled: input.enabled,
        agentId: input.agentId,
        phoneNumberId: input.phoneNumberId,
        displayNumber: input.displayNumber,
        monthlyMinutes: input.monthlyMinutes,
        maxCallMinutes: input.maxCallMinutes,
        warnPercent: input.warnPercent,
        rejectQrCalls: input.rejectQrCalls,
        ...postCall,
      })
      .where(eq(copilotVoiceSettings.id, before.id))
    const diff: Record<string, unknown> = {}
    const pairs: [string, unknown, unknown][] = [
      ['enabled', before.enabled, input.enabled],
      ['agentId', before.agentId, input.agentId],
      ['phoneNumberId', before.phoneNumberId, input.phoneNumberId],
      ['displayNumber', before.displayNumber, input.displayNumber],
      ['monthlyMinutes', before.monthlyMinutes, input.monthlyMinutes],
      ['maxCallMinutes', before.maxCallMinutes, input.maxCallMinutes],
      ['warnPercent', before.warnPercent, input.warnPercent],
      ['rejectQrCalls', before.rejectQrCalls, input.rejectQrCalls],
    ]
    for (const [k, from, to] of pairs) if (from !== to) diff[k] = { from, to }
    if (input.postCallSecret !== undefined)
      diff.postCallSignature = input.postCallSecret ? 'puesta' : 'quitada'
    await audit(tx, scope, {
      action: 'copilot_voice.settings_updated',
      entity: 'copilot_voice_settings',
      entityId: before.id,
      diff,
    })
    return created || before.rejectQrCalls !== input.rejectQrCalls
  })
  // Fuera de la transacción: Evolution puede tardar; una falla no deshace lo guardado.
  if (qrChanged) {
    await applyQrCallRejection(deps, tenantId, input.rejectQrCalls).catch((err: unknown) =>
      scope.log.warn(
        { err: String(err) },
        'llamadas: no se pudo aplicar el rechazo en la línea QR',
      ),
    )
  }
  return getVoiceState(deps, scope, now)
}

/** «Probar»: la clave de Integraciones lee el agente configurado (sin llamar a nadie). */
export async function testVoice(deps: Deps, scope: Scope, now: Date): Promise<CopilotVoiceTest> {
  const tenantId = scope.auth.tenant.id
  const key = await elevenLabsKey(deps, tenantId)
  const row = await scope.db.read((tx) => rowOf(tx, tenantId))
  if (!key) return { ok: false, message: TEST_MESSAGES.invalid_key ?? '', agentName: null }
  if (!row?.agentId) {
    return {
      ok: false,
      message: 'Escribe el ID del agente de ElevenLabs y guarda.',
      agentName: null,
    }
  }
  let out: CopilotVoiceTest
  try {
    const { name } = await voiceAgentOf(deps as AppDeps).checkAgent(key, row.agentId)
    out = { ok: true, message: `Conectado al agente «${name ?? row.agentId}».`, agentName: name }
  } catch (err) {
    const code = err instanceof VoiceAgentError ? err.code : 'unavailable'
    out = {
      ok: false,
      message: TEST_MESSAGES[code] ?? TEST_MESSAGES.unavailable ?? '',
      agentName: null,
    }
  }
  await scope.db.run(async (tx) => {
    await tx
      .update(copilotVoiceSettings)
      .set({ lastTestAt: now, lastTestOk: out.ok, lastTestMessage: out.message })
      .where(eq(copilotVoiceSettings.id, row.id))
    await audit(tx, scope, {
      action: 'copilot_voice.tested',
      entity: 'copilot_voice_settings',
      entityId: row.id,
      diff: { ok: out.ok },
    })
  })
  return out
}

/** Secreto nuevo de las herramientas (el anterior deja de servir al instante). Se ve una vez. */
export async function rotateToolSecret(deps: Deps, scope: Scope): Promise<CopilotVoiceSecret> {
  const tenantId = scope.auth.tenant.id
  const secret = newToolSecret()
  await scope.db.run(async (tx) => {
    const { row } = await ensureRow(tx, tenantId)
    await tx
      .update(copilotVoiceSettings)
      .set({ toolSecretEnc: sealSecret(deps.cipher, tenantId, 'tool', secret) })
      .where(eq(copilotVoiceSettings.id, row.id))
    await audit(tx, scope, {
      action: 'copilot_voice.tool_header_rotated',
      entity: 'copilot_voice_settings',
      entityId: row.id,
      diff: { had: Boolean(row.toolSecretEnc) },
    })
  })
  return { secret, header: TOOL_SECRET_HEADER }
}
