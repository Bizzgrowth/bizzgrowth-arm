import {
  AI_ALERT_TARGET_KIND_LABELS,
  AI_ALERT_TENANT_TOPICS,
  AI_ALERT_TOPIC_LABELS,
  type AiAlertTarget,
  type AiAlertTopic,
  aiAlertTargetUpdateSchema,
  copilotConfirmConfigSchema,
  graphemes,
  maskEmail,
  maskPhone,
} from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import { getConfig, updateTarget } from '../../ai-alerts/targets'
import { getConfirmState, putConfirmConfig } from '../confirm-emojis'
import { waSafe } from '../format'
import {
  type AreaResult,
  assertUnchanged,
  CHANGED_MEANWHILE,
  currentLines,
  fail,
  flatChanges,
  type SettingsArea,
} from './settings-base'
import { type FieldSpec, fold, parseField, same, zodText } from './settings-fields'
import type { ActionCtx } from './types'

/*
 * Configuración › Notificaciones por WhatsApp (`settings:manage`): los EMOJIS que confirman al
 * copiloto (`putConfirmConfig`) y los AVISOS al equipo (a quién llega qué: encender/apagar un
 * destino y sus temas, `updateTarget` de ai-alerts). Agregar o borrar destinos (celulares, correos,
 * grupos nuevos) sigue en el panel: hay que escribir el número o el correo y probarlo.
 */

// --- Emojis de confirmación ---------------------------------------------------------------------

const EMOJIS: Record<string, FieldSpec> = {
  yes: { type: 'text', label: 'Emojis que confirman (SÍ)', max: 200 },
  no: { type: 'text', label: 'Emojis que cancelan (NO)', max: 200 },
  as_reaction: { type: 'bool', label: 'Valen como reacción' },
  as_message: { type: 'bool', label: 'Valen como mensaje' },
}

const emojiList = (raw: unknown): string[] =>
  (Array.isArray(raw) ? raw.map(String) : graphemes(String(raw ?? ''))).filter((g) => g.trim())

export const confirmEmojisArea: SettingsArea = {
  key: 'confirm_emojis',
  hint: 'yes (lista de emojis), no (lista de emojis), as_reaction (true|false), as_message (true|false)',
  async show(ctx) {
    const { config } = await getConfirmState(ctx.scope)
    return [
      '⚙️ *Emojis para confirmar al copiloto*',
      ...currentLines(EMOJIS, {
        yes: config.yes.join(' '),
        no: config.no.join(' '),
        as_reaction: config.asReaction,
        as_message: config.asMessage,
      }),
    ]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const { config } = await getConfirmState(ctx.scope)
    const current = {
      yes: config.yes.join(' '),
      no: config.no.join(' '),
      as_reaction: config.asReaction,
      as_message: config.asMessage,
    }
    const norm = { ...changes }
    for (const k of ['yes', 'no'] as const) {
      if (k in norm) norm[k] = emojiList(norm[k]).join(' ')
    }
    const r = flatChanges(EMOJIS, current, norm)
    if (!r.ok) return r.result
    const next = { ...current, ...r.value.patch }
    const parsed = copilotConfirmConfigSchema.safeParse({
      yes: emojiList(next.yes),
      no: emojiList(next.no),
      asReaction: next.as_reaction,
      asMessage: next.as_message,
    })
    if (!parsed.success) return fail(`No puedo guardar eso:\n${zodText(parsed.error)}`)
    return {
      ok: true,
      payload: { area: 'confirm_emojis', config: parsed.data, before: current },
      lines: ['⚙️ *Emojis para confirmar al copiloto*:', ...r.value.lines],
    }
  },
  async apply(ctx, payload) {
    const { config } = await getConfirmState(ctx.scope)
    const now = {
      yes: config.yes.join(' '),
      no: config.no.join(' '),
      as_reaction: config.asReaction,
      as_message: config.asMessage,
    }
    if (!same(now, payload.before)) throw errors.conflict(CHANGED_MEANWHILE)
    await putConfirmConfig(ctx.scope, copilotConfirmConfigSchema.parse(payload.config))
    return '✅ Emojis de confirmación guardados.'
  },
}

// --- Avisos al equipo (destinos y temas) --------------------------------------------------------

const TOPICS = Object.fromEntries(
  AI_ALERT_TENANT_TOPICS.map((t) => [t, AI_ALERT_TOPIC_LABELS[t]]),
) as Record<AiAlertTopic, string>
const TOPIC_LIST: FieldSpec = { type: 'list', label: 'Avisos', options: TOPICS }

const owner = (ctx: ActionCtx) => ({ kind: 'tenant' as const, scope: ctx.scope })

/** Nombre del destino SIN el dato de contacto completo (celulares y correos enmascarados). */
function targetName(t: AiAlertTarget): string {
  const value =
    t.kind === 'whatsapp' ? maskPhone(t.value) : t.kind === 'email' ? maskEmail(t.value) : ''
  const name = t.label ? `«${waSafe(t.label)}»` : value || 'sin nombre'
  return `${AI_ALERT_TARGET_KIND_LABELS[t.kind]} ${name}`
}

const topicsText = (t: AiAlertTarget) =>
  t.topics.map((x) => TOPICS[x] ?? x).join(', ') || '(ninguno)'

const targetsOf = async (ctx: ActionCtx) => (await getConfig(ctx.deps, owner(ctx))).targets

/** Destino por su número de la lista o por su nombre. */
function pickTarget(list: AiAlertTarget[], raw: unknown): AiAlertTarget | null {
  const n = Number(raw)
  if (Number.isInteger(n) && n >= 1 && n <= list.length) return list[n - 1] ?? null
  const t = fold(String(raw ?? ''))
  if (!t) return null
  const hits = list.filter((x) => x.label && fold(x.label).includes(t))
  return hits.length === 1 ? (hits[0] ?? null) : null
}

export const alertsArea: SettingsArea = {
  key: 'alerts',
  hint: `target (número de la lista o nombre del destino), enabled (true|false), topics (lista completa: ${AI_ALERT_TENANT_TOPICS.join('|')}), add_topics, remove_topics`,
  async show(ctx) {
    const list = await targetsOf(ctx)
    return [
      '⚙️ *Avisos al equipo* (a quién llega qué)',
      ...(list.length
        ? list.map(
            (t, i) =>
              `${i + 1}) ${targetName(t)}: ${topicsText(t)}${t.enabled ? '' : ' · *apagado*'}`,
          )
        : ['• No hay destinos: se agregan en la plataforma (Configuración › Notificaciones).']),
    ]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const list = await targetsOf(ctx)
    const t = pickTarget(list, changes.target)
    if (!t) {
      const options = list.map((x, i) => `${i + 1}) ${targetName(x)}`).join('\n')
      return fail(
        `¿A cuál destino de los avisos?\n${options || '(no hay destinos)'}\nRespóndeme con el número.`,
      )
    }
    const patch: { enabled?: boolean; topics?: AiAlertTopic[] } = {}
    const lines: string[] = []
    if (changes.enabled !== undefined) {
      const v = parseField({ type: 'bool', label: 'Encendido' }, changes.enabled)
      if (!v.ok) return fail(v.message)
      if (v.value !== t.enabled) {
        patch.enabled = v.value as boolean
        lines.push(
          `• Destino: ${t.enabled ? 'encendido' : 'apagado'} → *${v.value ? 'encendido' : 'apagado'}*`,
        )
      }
    }
    let topics = [...t.topics]
    for (const [k, mode] of [
      ['topics', 'set'],
      ['add_topics', 'add'],
      ['remove_topics', 'remove'],
    ] as const) {
      if (changes[k] === undefined) continue
      const v = parseField(TOPIC_LIST, changes[k])
      if (!v.ok) return fail(v.message)
      const asked = v.value as AiAlertTopic[]
      topics =
        mode === 'set'
          ? asked
          : mode === 'add'
            ? [...new Set([...topics, ...asked])]
            : topics.filter((x) => !asked.includes(x))
    }
    // En el orden del panel (el que guarda la API).
    topics = AI_ALERT_TENANT_TOPICS.filter((x) => topics.includes(x))
    if (
      !same(
        topics,
        AI_ALERT_TENANT_TOPICS.filter((x) => t.topics.includes(x)),
      )
    ) {
      patch.topics = topics
      lines.push(
        `• Avisos: ${topicsText(t)} → *${topics.map((x) => TOPICS[x]).join(', ') || '(ninguno)'}*`,
      )
      if (t.topics.includes('copilot') && !topics.includes('copilot')) {
        lines.push('⚠️ En ese grupo el copiloto dejará de responder.')
      }
    }
    if (!lines.length) {
      return {
        ok: false,
        reply: `Ya está así: ${targetName(t)}: ${topicsText(t)}`,
        code: 'validation',
        noChange: true,
      }
    }
    const parsed = aiAlertTargetUpdateSchema.safeParse(patch)
    if (!parsed.success) return fail(`No puedo guardar eso:\n${zodText(parsed.error)}`)
    if (t.kind !== 'group' && parsed.data.topics?.includes('copilot')) {
      return fail(
        'El copiloto del equipo solo se activa en GRUPOS (en un chat directo cada persona autorizada ya le escribe sin registrarse).',
      )
    }
    return {
      ok: true,
      payload: {
        area: 'alerts',
        id: t.id,
        patch: parsed.data,
        before: { enabled: t.enabled, topics: t.topics },
      },
      lines: [`🔔 *Avisos a ${targetName(t)}*:`, ...lines],
    }
  },
  async apply(ctx, payload) {
    const list = await targetsOf(ctx)
    const t = list.find((x) => x.id === payload.id)
    if (!t) throw errors.conflict(CHANGED_MEANWHILE)
    assertUnchanged(
      { enabled: t.enabled, topics: t.topics },
      payload.before as Record<string, unknown>,
    )
    const saved = await updateTarget(
      ctx.deps,
      owner(ctx),
      String(payload.id),
      aiAlertTargetUpdateSchema.parse(payload.patch),
    )
    return `✅ Avisos a ${targetName(saved)}: ${topicsText(saved)}${saved.enabled ? '' : ' (apagado)'}.`
  },
}
