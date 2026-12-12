import { noteStep } from '../../../lib/step-trace'
import { noPermission, proposeOps } from '../confirm'
import { describeError, reportFailure } from '../errors'
import { withAskedPeriod } from '../period'
import { COPILOT_QUERIES, isQueryKind, scopeAllowsQuery } from './registry'
import type { ActionCtx } from './types'

/*
 * CONSULTAS del turno (intención `query` de la IA o las consultas que vengan junto con
 * acciones): se responden YA, sin propuesta ni SÍ. Se vuelve a verificar el nivel de la persona
 * (la ficha de un propietario exige «Consultar y hacer cambios»). Cada negativa o falla queda en el
 * monitor con su código (errors.ts) y la persona recibe un mensaje claro: nunca silencio.
 */

export type SayLogged = (text: string, log?: string) => Promise<string | null>

const PERMISSION =
  'Eso muestra datos personales del propietario: solo lo ve quien tiene el nivel «Consultar y hacer cambios».'

/** Temas que responde cada consulta: un texto de la IA sobre ese tema podría contradecirla. */
const TOPIC: Record<string, RegExp> = {
  list_appointments: /\b(citas?|visitas?|agend)/i,
  list_leads: /\b(clientes?|leads?|estado)/i,
  lead_details: /\b(estado|notas?|asesor)/i,
  stats: /\d/,
  change_history: /\b(cambi|historial)/i,
  owner_details: /\b(propietari|due[ñn]o)/i,
  // el precio o los datos de un apartamento los da la consulta (nunca dos veces).
  property_details: /(precio|millones|\$\s?\d|cuesta|vale\b|habitaci|disponible)/i,
  // lo de internet lo responde SOLO la búsqueda con sus fuentes: nada que la IA anuncie o
  // adelante de memoria (cifras de mercado inventadas) acompaña al resultado.
  web_search: /[\s\S]/,
}

/**
 * el `text` de la IA que acompaña a una consulta solo se muestra si responde OTRA cosa (p. ej.
 * el precio del 406 junto con «¿qué citas hay?»). Si anuncia el resultado («estas son tus citas:»)
 * o habla del mismo tema, se descarta: el resultado lo arma SIEMPRE el servidor y un «no hay citas»
 * escrito por la IA nunca debe llegar al equipo junto a (o en lugar de) las citas reales.
 */
export function keepIntro(intro: string | null, ops: { action: string }[]): string | null {
  const t = intro?.trim() ?? ''
  if (!t || t.endsWith(':')) return null
  return ops.some((o) => TOPIC[o.action]?.test(t)) ? null : t
}

export async function runQueries(
  ctx: ActionCtx,
  ops: { action: string; params: Record<string, unknown> }[],
  say: SayLogged,
  /** lo que la IA contestó con los datos (otra pregunta del mismo mensaje), antes. */
  intro: string | null = null,
): Promise<void> {
  const texts: string[] = []
  const logs: string[] = []
  const tenantId = ctx.scope.auth.tenant.id
  const kept = keepIntro(intro, ops)
  let introUsed = false
  for (const raw of ops) {
    if (!isQueryKind(raw.action)) continue
    // (red de seguridad): la persona nombró un periodo y la consulta llegó sin fecha → se
    // aplica el del texto (nunca datos de todos los tiempos a una pregunta con fecha).
    const net = withAskedPeriod(raw, ctx.asked, ctx)
    if (net.applied) {
      noteStep('copilot_period', 'ok', { action: raw.action, applied: 'from_text' })
    }
    const op = { action: raw.action, params: net.params }
    const def = COPILOT_QUERIES[raw.action]
    let text: string
    let log: string
    const denied =
      def.level === 'edit' && !ctx.member.canEdit
        ? PERMISSION
        : ctx.scope.linkedUserGone || !scopeAllowsQuery(ctx.scope, def.kind)
          ? noPermission(ctx)
          : null
    if (denied) {
      text = await reportFailure(
        ctx.deps,
        tenantId,
        { code: 'permission', message: denied },
        { action: op.action, stage: 'query' },
      )
      log = text
    } else {
      try {
        const r = await def.run(kept ? { ...ctx, intro: kept } : ctx, op.params)
        if (r.ok) {
          text = r.text
          if (r.usedIntro) introUsed = true
          // la consulta y el tamaño de su resultado quedan en la traza (nunca el contenido).
          noteStep('copilot_query', 'ok', { action: op.action, lines: r.text.split('\n').length })
          // Auditoría 2 (H-INY): a la bitácora (que la IA relee como «Tú: …») va un RESUMEN, nunca
          // la salida completa: trae datos que controlan terceros (p. ej. el nombre de un cliente).
          log =
            r.log ??
            `(Le respondí la consulta ${op.action}: ${r.text.split('\n').length} línea(s); el detalle no queda en este historial.)`
        } else {
          text = await reportFailure(
            ctx.deps,
            tenantId,
            { code: r.code, message: r.reply },
            { action: op.action, stage: 'query' },
          )
          log = text
        }
      } catch (err) {
        text = await reportFailure(
          ctx.deps,
          tenantId,
          describeError(err),
          { action: op.action, stage: 'query' },
          err,
        )
        log = text
      }
    }
    texts.push(text)
    logs.push(log)
  }
  if (!texts.length) {
    const text = 'No entendí qué consultar. ¿Me lo dices de otra forma?'
    await reportFailure(
      ctx.deps,
      tenantId,
      { code: 'ai_invalid', message: text },
      { stage: 'query' },
    )
    await say(text)
    return
  }
  const head = kept && !introUsed ? [kept] : []
  // Una vista previa ya lo dijo todo en su pie (y quedó en la memoria del chat): sin texto extra.
  const keep = texts.map((t) => t.trim() !== '')
  const body = [...head, ...texts.filter((_, i) => keep[i])]
  if (!body.length) return
  await say(body.join('\n\n'), [...head, ...logs.filter((_, i) => keep[i])].join('\n\n'))
}

type AiOp = { action: string; params: Record<string, unknown> }

/**
 * Parámetros que SOLO pone el servidor (la opción elegida por número: `lead_id`, `owner_id`,
 * `appointment_id`…): si vienen de la IA se descartan. Nunca se acepta un id crudo de la IA.
 */
export function cleanAiOps(ops: AiOp[]): AiOp[] {
  return ops.map((o) => ({
    action: o.action,
    params: Object.fromEntries(
      Object.entries(o.params ?? {}).filter(([k]) => !k.endsWith('_id') && k !== 'id'),
    ),
  }))
}

const CAN_ONLY_QUERY =
  'Tú puedes consultar. Para hacer cambios, el administrador te debe dar el nivel «consultar y hacer cambios».'

/**
 * operaciones que devolvió la IA (intención `query` o `actions`): las consultas se responden
 * ya; los cambios se PROPONEN (confirm.ts) y solo con el nivel de cambios.
 */
export async function handleAiOps(
  ctx: ActionCtx,
  raw: AiOp[],
  rejected: string[],
  say: SayLogged,
  /** operaciones que la IA pidió y no se pueden (se avisa junto con lo que sí). */
  skipped = 0,
  extra: { intro?: string | null } = {},
): Promise<void> {
  const ops = cleanAiOps(raw)
  const queries = ops.filter((o) => isQueryKind(o.action))
  const changes = ops.filter((o) => !isQueryKind(o.action))
  if (queries.length) await runQueries(ctx, queries, say, extra.intro ?? null)
  if (!changes.length) {
    if (!queries.length) await runQueries(ctx, [], say)
    return
  }
  if (!ctx.member.canEdit) {
    await say(
      await reportFailure(
        ctx.deps,
        ctx.scope.auth.tenant.id,
        { code: 'permission', message: CAN_ONLY_QUERY },
        { stage: 'propose', action: changes[0]?.action ?? 'none' },
      ),
    )
    return
  }
  await proposeOps(ctx, changes, rejected, (text) => say(text), skipped)
}
