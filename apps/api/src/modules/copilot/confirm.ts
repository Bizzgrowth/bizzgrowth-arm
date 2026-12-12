import { COPILOT_PROPOSAL_MINUTES } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { copilotActions } from '../../db/schema'
import { logStep } from '../messaging/store'
import { COPILOT_ACTIONS, executeOps, isActionKind, scopeAllows } from './actions/registry'
import type { ActionCtx, PreparedChoice, PreparedOp } from './actions/types'
import { loadConfirmConfig } from './confirm-emojis'
import type { CopilotRefs } from './context'
import { type CopilotErrorCode, describeError, reportFailure } from './errors'
import { CONFIRM_HINT } from './format'
import { usedRefs } from './pending-refs'
import {
  type ActionRow,
  claimProposal,
  closeProposal,
  type ProposalPayload,
  pendingOf,
  saveProposal,
  setSummaryMessage,
} from './proposals'

/*
 * PROPONER y CONFIRMAR. Proponer = validar cada operación con su definición del registro
 * (`prepare`), juntar TODO en un solo resumen y guardarlo como LA propuesta pendiente de esa persona
 * en ese chat (corregir la reemplaza). Confirmar (SÍ de la misma persona, antes del plazo) =
 * volver a verificar su nivel, reclamar la propuesta y ejecutar con los servicios del panel.
 */

type Say = (text: string) => Promise<string | null>
const tenantOf = (ctx: ActionCtx) => ctx.scope.auth.tenant.id

const NEEDS_USER =
  'Para eso un administrador debe vincular tu WhatsApp a tu usuario del equipo en Configuración › Notificaciones › Copiloto del equipo (botón «Vincular» junto a tu nombre).'

const ROLE_NAME: Record<string, string> = {
  admin: 'administrador',
  agent: 'asesor',
  read_only: 'solo lectura',
}

/** Auditoría A1/M1: la persona actúa con los permisos del panel de su usuario vinculado. */
export const noPermission = (ctx: ActionCtx) =>
  ctx.scope.linkedUserGone
    ? 'Tu WhatsApp está vinculado a un usuario del equipo que ya no está activo: no hice nada. Un administrador lo revisa en Configuración › Notificaciones › Copiloto del equipo.'
    : `Tu usuario del equipo (${ROLE_NAME[ctx.scope.effectiveRole] ?? ctx.scope.effectiveRole}) no tiene permiso para eso en la plataforma, así que tampoco por aquí: no hice nada.`

export async function proposeOps(
  ctx: ActionCtx,
  ops: { action: string; params: Record<string, unknown> }[],
  rejected: string[],
  say: Say,
  skipped = 0,
): Promise<void> {
  const prepared: PreparedOp[] = []
  const problems: { reply: string; code: CopilotErrorCode; action: string; noChange?: boolean }[] =
    []
  let choice: PreparedChoice | undefined
  const wanted = [...ops]
  // Llegaron fotos y nadie dijo a dónde van: al único apartamento de la propuesta.
  if (ctx.media.length && !wanted.some((o) => o.action === 'add_photos')) {
    const targets = wanted.filter((o) => ['edit_property', 'create_property'].includes(o.action))
    if (targets.length === 1) {
      const t = targets[0]
      const property = t?.action === 'create_property' ? 'NEW' : t?.params.property
      wanted.push({ action: 'add_photos', params: { property } })
    }
  }
  for (const op of wanted) {
    if (!isActionKind(op.action)) continue
    const def = COPILOT_ACTIONS[op.action]
    if (ctx.scope.linkedUserGone || !scopeAllows(ctx.scope, op.action)) {
      problems.push({ reply: noPermission(ctx), code: 'permission', action: op.action })
      continue
    }
    if (def.needsUser && !ctx.scope.teamUser) {
      problems.push({ reply: NEEDS_USER, code: 'permission', action: op.action })
      continue
    }
    try {
      const r = await def.prepare(ctx, op.params)
      if (r.ok) prepared.push(r.op)
      else {
        problems.push({ reply: r.reply, code: r.code, action: op.action, noChange: r.noChange })
        choice ??= r.choice
      }
    } catch (err) {
      const failure = describeError(err)
      const reply = await reportFailure(
        ctx.deps,
        tenantOf(ctx),
        failure,
        { action: op.action },
        err,
      )
      problems.push({ reply, code: failure.code, action: op.action })
    }
  }
  if (!prepared.length && !problems.length) {
    problems.push({
      reply: 'No entendí qué cambiar. ¿Me lo dices de nuevo?',
      code: 'ai_invalid',
      action: 'none',
    })
  }
  if (problems.length) {
    // Toda negativa queda en el monitor con su código (sin el texto del pedido).
    for (const p of problems.filter((x) => x.code !== 'unexpected')) {
      await reportFailure(
        ctx.deps,
        tenantOf(ctx),
        { code: p.code, message: p.reply },
        { action: p.action, stage: 'propose' },
      )
    }
    let text = [...new Set(problems.map((p) => p.reply))].join('\n')
    // (campaña B11): «no perdón, 394» cuando ya está en 394 = la corrección deja la propuesta
    // pendiente sin nada que hacer: se descarta (antes quedaba viva la de 399 y un SÍ la aplicaba).
    if (!prepared.length && problems.every((p) => p.noChange)) {
      const pending = await pendingOf(ctx.deps, tenantOf(ctx), ctx.chat.chat, ctx.member.id)
      const closed =
        pending &&
        (await closeProposal(
          ctx.deps,
          pending.id,
          'cancelled',
          'corregida: ya estaba así',
          ctx.now,
        ))
      if (closed) text = `${text}\nDescarté la propuesta anterior: no hice ningún cambio.`
    }
    if (choice) {
      // Queda guardado para elegir por número en el mismo hilo (no se puede confirmar todavía).
      await saveProposal(ctx.deps, {
        tenantId: tenantOf(ctx),
        chat: ctx.chat.chat,
        targetId: ctx.chat.target?.id ?? null,
        memberId: ctx.member.id,
        payload: { ops: [], ai: ops, summary: text, choice, refs: snapshotRefs(ctx) },
        now: ctx.now,
      })
    }
    await say(text)
    return
  }
  const note = [
    ...(rejected.length
      ? [`(No incluí: ${rejected.join(', ')}; eso se cambia en la plataforma.)`]
      : []),
    // el pedido mezclaba algo que no se puede por aquí: se propone lo que sí y se dice.
    ...(skipped
      ? ['(Una parte de tu pedido no la puedo hacer por aquí; arriba va lo que sí.)']
      : []),
  ]
  const summary = [...prepared.flatMap((p) => p.summary), ...note].join('\n')
  const row = await saveProposal(ctx.deps, {
    tenantId: ctx.scope.auth.tenant.id,
    chat: ctx.chat.chat,
    targetId: ctx.chat.target?.id ?? null,
    memberId: ctx.member.id,
    payload: {
      ops: prepared,
      ai: ops,
      summary,
      // con las referencias de este turno, la corrección del siguiente las traduce
      // (pending-refs.ts) aunque la lista se haya reordenado.
      refs: usedRefs(ops, ctx.refs),
      requestId: ctx.requestId ?? null,
    } satisfies ProposalPayload,
    now: ctx.now,
  })
  const emojis = await loadConfirmConfig(ctx.deps, ctx.scope.auth.tenant.id)
  const hint = CONFIRM_HINT(COPILOT_PROPOSAL_MINUTES, ctx.chat.group, emojis)
  const id = await say(`${summary}\n\n${hint}`)
  await setSummaryMessage(ctx.deps, row.id, id)
  // Las fotos de la propuesta ya no se juntan con otro pedido (store.ts `usedMedia`).
  await logStep(ctx.deps, {
    tenantId: ctx.scope.auth.tenant.id,
    step: 'copilot_proposal',
    status: 'ok',
    details: { ops: prepared.map((p) => p.kind) },
  })
}

/** Referencias del turno (P1…, L1…) para volver a preparar al elegir una opción. */
function snapshotRefs(ctx: ActionCtx): Record<string, [string, unknown][]> {
  return Object.fromEntries(Object.entries(ctx.refs).map(([k, m]) => [k, [...m.entries()]]))
}

export function refsFrom(snapshot: Record<string, [string, unknown][]> | undefined): CopilotRefs {
  const m = <T>(k: string) => new Map((snapshot?.[k] ?? []) as [string, T][])
  return { P: m('P'), L: m('L'), E: m('E'), U: m('U'), O: m('O'), A: m('A') }
}

const CHOICE = /^(?:el|la|opci[oó]n|n[uú]mero)?\s*#?(\d{1,2})[.)]?$/i

/**
 * ¿Respondió con el número de una opción? Vuelve a preparar la acción con la opción elegida y
 * muestra la propuesta (o lo que falte). true = lo atendió.
 */
export async function resolveChoice(
  ctx: ActionCtx,
  pending: ActionRow,
  text: string,
  say: Say,
): Promise<boolean> {
  const payload = pending.payload as ProposalPayload
  const choice = payload.choice
  const n = Number(CHOICE.exec(text.trim())?.[1])
  if (!choice || !Number.isInteger(n)) return false
  const option = choice.options[n - 1]
  if (!option) {
    await say(`Elige un número del 1 al ${choice.options.length}.`)
    return true
  }
  const ops = payload.ai.map((o) =>
    o.action === choice.action && JSON.stringify(o.params) === JSON.stringify(choice.params)
      ? { action: o.action, params: { ...o.params, [choice.param]: option.id } }
      : o,
  )
  await proposeOps({ ...ctx, refs: refsFrom(payload.refs) }, ops, [], say)
  return true
}

/** SÍ de la persona: devuelve el texto del resultado. */
export async function confirmProposal(ctx: ActionCtx, pending: ActionRow): Promise<string> {
  const { deps, member, now } = ctx
  if ((pending.payload as ProposalPayload).choice) {
    return 'Primero dime cuál: respóndeme con el número de la opción.'
  }
  if (pending.expiresAt.getTime() < now.getTime()) {
    await closeProposal(deps, pending.id, 'expired', 'venció sin confirmar', now)
    return reportFailure(
      deps,
      tenantOf(ctx),
      {
        code: 'expired',
        message: `Esa propuesta ya venció (${COPILOT_PROPOSAL_MINUTES} min) y no hice nada. Pídemelo de nuevo y te la muestro.`,
      },
      { stage: 'confirm' },
    )
  }
  // Se vuelve a verificar el nivel AL CONFIRMAR (la persona pasó los filtros con este mensaje).
  // lo que no cambia nada (enviar todas las fotos) no exige el nivel de cambios.
  const needsEdit = (pending.payload as ProposalPayload).ops.some(
    (o) => !COPILOT_ACTIONS[o.kind]?.readOnly,
  )
  if (needsEdit && !member.canEdit) {
    await closeProposal(deps, pending.id, 'cancelled', 'sin nivel de cambios', now)
    return reportFailure(
      deps,
      tenantOf(ctx),
      { code: 'permission', message: 'Ya no tienes el nivel para hacer cambios: no hice nada.' },
      { stage: 'confirm' },
    )
  }
  const payload = pending.payload as ProposalPayload
  // Auditoría A1/M1: permisos del panel y usuario vinculado ACTIVO, también al confirmar.
  if (ctx.scope.linkedUserGone || payload.ops.some((o) => !scopeAllows(ctx.scope, o.kind))) {
    await closeProposal(deps, pending.id, 'cancelled', 'sin permiso', now)
    return reportFailure(
      deps,
      tenantOf(ctx),
      { code: 'permission', message: noPermission(ctx) },
      { stage: 'confirm' },
    )
  }
  if (payload.ops.some((o) => COPILOT_ACTIONS[o.kind]?.needsUser) && !ctx.scope.teamUser) {
    await closeProposal(deps, pending.id, 'cancelled', 'sin usuario vinculado', now)
    return reportFailure(
      deps,
      tenantOf(ctx),
      { code: 'permission', message: NEEDS_USER },
      {
        stage: 'confirm',
      },
    )
  }
  // reclamar = volver a verificar (con las filas bloqueadas) que nadie la apagó.
  const claim = await claimProposal(deps, {
    id: pending.id,
    tenantId: tenantOf(ctx),
    memberId: member.id,
    now,
    needsEdit,
  })
  if (claim === 'off') {
    await closeProposal(deps, pending.id, 'cancelled', 'copiloto apagado', now)
    return reportFailure(
      deps,
      tenantOf(ctx),
      { code: 'permission', message: 'El copiloto está apagado para ti: no hice nada.' },
      { stage: 'confirm' },
    )
  }
  if (claim === 'resolved') {
    return reportFailure(
      deps,
      tenantOf(ctx),
      { code: 'expired', message: 'Esa propuesta ya se había resuelto: no hice nada más.' },
      { stage: 'confirm' },
    )
  }
  const lines = await executeOps(ctx, payload.ops)
  const failed = lines.some((l) => l.startsWith('⚠️'))
  await deps.data.withSystem((tx) =>
    tx
      .update(copilotActions)
      .set({ status: failed ? 'failed' : 'applied', result: lines.join('\n').slice(0, 2000) })
      .where(eq(copilotActions.id, pending.id)),
  )
  await logStep(deps, {
    tenantId: ctx.scope.auth.tenant.id,
    step: 'copilot_applied',
    status: failed ? 'error' : 'ok',
    details: { ops: payload.ops.map((o) => o.kind) },
  })
  return lines.join('\n') || 'Listo.'
}
