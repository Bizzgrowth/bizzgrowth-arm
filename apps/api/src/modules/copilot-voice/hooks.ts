import { fail } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { copilotVoiceSettings } from '../../db/schema'
import { createElevenLabsVoiceAgent } from '../../integrations/voice/elevenlabs'
import type { VoiceAgentProvider } from '../../integrations/voice/types'
import { callGate, checkPin, hangUp, openCall, rejectCall, TEAM_ONLY, timezoneOf } from './calls'
import { handlePostCall, warnPinLocked } from './finish'
import { openSecret, pinDigits, secretEquals, TOOL_SECRET_HEADER } from './secrets'
import { voiceRequest } from './turn'
import { minutesText, monthUsage, remainingSeconds, type VoiceSettingsRow } from './usage'

/*
 * WEBHOOKS DEL AGENTE DE VOZ (`/webhooks/voice/elevenlabs/:id/…`, grupo externo `webhook` de
 * route-policies.ts; `:id` = la fila de ajustes de la inmobiliaria). Autenticación:
 *   - `init` y `tools/*`: cabecera `x-copilot-voice-secret` = secreto de ESA inmobiliaria
 *     (generado por la plataforma, cifrado en la base; en ElevenLabs se guarda como «secret»).
 *   - `post-call`: firma HMAC `ElevenLabs-Signature` con el secreto del webhook post-llamada.
 * Sin firma o con una incorrecta → 401 (igual si el `:id` no existe: no se revela). La identidad de
 * quien llama (`caller_id`) y la conversación llegan de variables de SISTEMA de ElevenLabs (no las
 * escribe el modelo); el PIN y el pedido sí los dicta la persona.
 */

const UUID = /^[0-9a-f-]{36}$/i
const MAX_BODY = 256 * 1024

const idOf = z.string().trim().min(1).max(200)
const baseSchema = z.object({
  conversation_id: idOf,
  caller_id: z.string().trim().max(200).nullish(),
  called_number: z.string().trim().max(200).nullish(),
})
const pinSchema = baseSchema.extend({ pin: z.union([z.string().max(60), z.number()]).nullish() })
const askSchema = baseSchema.extend({
  pedido: z.string().max(4000).nullish(),
  historial: z.unknown().optional(),
})
const initSchema = z.object({
  caller_id: z.string().trim().max(200).nullish(),
  called_number: z.string().trim().max(200).nullish(),
  conversation_id: idOf.nullish(),
  agent_id: z.string().max(200).nullish(),
})

export const voiceAgentOf = (deps: AppDeps): VoiceAgentProvider =>
  deps.integrations.voiceAgent ?? createElevenLabsVoiceAgent(deps.integrations.fetch)

export function voiceHookRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const unauthorized = () => fail('UNAUTHORIZED', 'Firma o secreto del webhook inválido')

  const settingsOf = async (id: string): Promise<VoiceSettingsRow | null> => {
    if (!UUID.test(id)) return null
    const [row] = await deps.data.withSystem(
      (tx) => tx.select().from(copilotVoiceSettings).where(eq(copilotVoiceSettings.id, id)),
      { readOnly: true },
    )
    return row ?? null
  }

  /** Secreto de las herramientas + cuerpo JSON (≤ 256 KB). */
  const authed = async (id: string, header: string | undefined, raw: string) => {
    const s = await settingsOf(id)
    const secret = s ? openSecret(deps.cipher, s.tenantId, 'tool', s.toolSecretEnc) : null
    if (!s || !secretEquals(header, secret)) return null
    try {
      return { s, body: raw.length > MAX_BODY ? null : (JSON.parse(raw) as unknown) }
    } catch {
      return { s, body: null }
    }
  }

  /** ¿La llamada entró por el número configurado? (si ElevenLabs lo envía). */
  const sameNumber = (s: VoiceSettingsRow, called: string | null | undefined) =>
    !called || !s.phoneNumberId || called.replace(/\D/g, '') === s.phoneNumberId

  // Webhook de inicio de la conversación: variables para el saludo (sin datos si no es del equipo).
  r.post('/elevenlabs/:id/init', async (c) => {
    const a = await authed(c.req.param('id'), c.req.header(TOOL_SECRET_HEADER), await c.req.text())
    if (!a) return c.json(unauthorized(), 401)
    const body = initSchema.safeParse(a.body)
    const now = deps.integrations.clock.now()
    const vars = { autorizado: 'no', nombre: '', saludo: TEAM_ONLY, minutos_restantes: '0' }
    if (body.success && sameNumber(a.s, body.data.called_number)) {
      const conv =
        body.data.conversation_id ?? `inicio:${now.getTime()}:${body.data.caller_id ?? ''}`
      const { call, member } = await openCall(deps, a.s, {
        conversationId: conv,
        callerId: body.data.caller_id ?? null,
        now,
      })
      const gate = await callGate(deps, a.s, call, member, now)
      if (member && !gate.stop) {
        const { timezone } = await timezoneOf(deps, a.s.tenantId)
        const usage = await deps.data.withSystem(
          (tx) =>
            monthUsage(tx, {
              tenantId: a.s.tenantId,
              timezone,
              now,
              maxCallMinutes: a.s.maxCallMinutes,
            }),
          { readOnly: true },
        )
        const first = member.name.split(/\s+/)[0] ?? member.name
        Object.assign(vars, {
          autorizado: 'si',
          nombre: first,
          saludo: `Hola, ${first}. Soy el copiloto. Para empezar, dime tu PIN.${gate.warn ? ` ${gate.warn}` : ''}`,
          minutos_restantes: minutesText(remainingSeconds(a.s, usage)),
        })
      } else if (gate.stop) {
        await rejectCall(deps, call, gate.stop)
        vars.saludo = hangUp(gate.stop).respuesta
      }
    }
    return c.json({ type: 'conversation_initiation_client_data', dynamic_variables: vars })
  })

  // Herramienta 1: el PIN (antes de él, nada más funciona).
  r.post('/elevenlabs/:id/tools/pin', async (c) => {
    const a = await authed(c.req.param('id'), c.req.header(TOOL_SECRET_HEADER), await c.req.text())
    if (!a) return c.json(unauthorized(), 401)
    const body = pinSchema.safeParse(a.body)
    if (!body.success || !sameNumber(a.s, body.data.called_number)) {
      return c.json(hangUp('unknown_caller'))
    }
    const now = deps.integrations.clock.now()
    const { call, member } = await openCall(deps, a.s, {
      conversationId: body.data.conversation_id,
      callerId: body.data.caller_id ?? null,
      now,
    })
    const gate = await callGate(deps, a.s, call, member, now)
    if (gate.stop || !member) {
      const reason = gate.stop ?? 'unknown_caller'
      await rejectCall(deps, call, reason)
      return c.json(hangUp(reason))
    }
    if (call.pinVerifiedAt) {
      return c.json({ respuesta: 'Ya verifiqué tu PIN. ¿Qué necesitas?', colgar: false })
    }
    const out = await checkPin(deps, call, member, pinDigits(body.data.pin), now)
    if (out.ok) {
      const first = member.name.split(/\s+/)[0] ?? member.name
      const warn = gate.warn ? ` ${gate.warn}` : ''
      return c.json({ respuesta: `Listo, ${first}. ¿Qué necesitas?${warn}`, colgar: false })
    }
    if (out.reason === 'wrong') {
      return c.json({
        respuesta: `Ese PIN no es correcto. Te ${out.left === 1 ? 'queda 1 intento' : `quedan ${out.left} intentos`}.`,
        colgar: false,
      })
    }
    await rejectCall(deps, call, out.reason)
    if (out.reason === 'pin_failed') {
      await warnPinLocked(deps, member).catch((err: unknown) =>
        c.var.log.warn({ err: String(err) }, 'llamada: no salió el aviso del PIN bloqueado'),
      )
    }
    return c.json(hangUp(out.reason))
  })

  // Herramienta 2: lo que la persona pide (consultas y cambios, igual que por chat).
  r.post('/elevenlabs/:id/tools/copiloto', async (c) => {
    const a = await authed(c.req.param('id'), c.req.header(TOOL_SECRET_HEADER), await c.req.text())
    if (!a) return c.json(unauthorized(), 401)
    const body = askSchema.safeParse(a.body)
    if (!body.success || !sameNumber(a.s, body.data.called_number)) {
      return c.json(hangUp('unknown_caller'))
    }
    const now = deps.integrations.clock.now()
    const { call, member } = await openCall(deps, a.s, {
      conversationId: body.data.conversation_id,
      callerId: body.data.caller_id ?? null,
      now,
    })
    const gate = await callGate(deps, a.s, call, member, now)
    if (gate.stop || !member) {
      const reason = gate.stop ?? 'unknown_caller'
      await rejectCall(deps, call, reason)
      return c.json(hangUp(reason))
    }
    if (!call.pinVerifiedAt) {
      return c.json({ respuesta: 'Primero dime tu PIN, por favor.', colgar: false })
    }
    const heard = voiceAgentOf(deps).parseHistory(body.data.historial)
    const out = await voiceRequest(deps, {
      call,
      member,
      pedido: body.data.pedido ?? '',
      heard,
      now,
    })
    return c.json(gate.warn ? { ...out, respuesta: `${out.respuesta} ${gate.warn}` } : out)
  })

  // Al colgar: firma HMAC del proveedor (sin firma válida → 401, sin tocar nada).
  r.post('/elevenlabs/:id/post-call', async (c) => {
    const s = await settingsOf(c.req.param('id'))
    const raw = await c.req.text()
    const secret = s ? openSecret(deps.cipher, s.tenantId, 'post_call', s.postCallSecretEnc) : null
    const agent = voiceAgentOf(deps)
    const now = deps.integrations.clock.now()
    const header = c.req.header('elevenlabs-signature')
    if (
      !s ||
      !secret ||
      raw.length > 4 * MAX_BODY ||
      !agent.verifyPostCall(raw, header, secret, now)
    ) {
      return c.json(unauthorized(), 401)
    }
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return c.json(fail('BAD_REQUEST', 'JSON inválido'), 400)
    }
    const done = await handlePostCall(deps, s, agent.parsePostCall(body), now)
    return c.json({ success: true, data: { handled: done === 'done' } })
  })

  return r
}
