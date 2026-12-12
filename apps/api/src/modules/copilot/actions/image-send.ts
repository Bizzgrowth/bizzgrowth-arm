import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import { aiAlertTargets, copilotMessages } from '../../../db/schema'
import { audit } from '../../../lib/audit'
import { errors } from '../../../lib/errors'
import { noteStep } from '../../../lib/step-trace'
import { alertChannel } from '../../ai-alerts/deliver'
import { bold, propertyName } from '../format'
import type { CopilotAttachment } from '../store'
import { formatLabel } from './image-formats'
import {
  type ImageRow,
  isExpired,
  latestPreview,
  previewByMessage,
  previewByNumber,
  sentPhotoByMessage,
} from './image-store'
import { loadProperty } from './property'
import {
  type ActionCtx,
  type ActionDef,
  type CopilotDeps,
  type Prepared,
  refuse,
  str,
} from './types'

/*
 * ENVIAR una vista previa (o una foto de una publicación) a OTRO destino del EQUIPO ya
 * registrado: los grupos y celulares de los avisos de la inmobiliaria (Configuración ›
 * Notificaciones, `ai_alert_targets`), encendidos y con nombre. Caso real: «¿la puedes enviar al
 * grupo de automatizaciones y marketing?». Nunca un número libre ni un cliente: el destino se busca
 * SOLO en esa lista (de ESTA inmobiliaria) y la IA recibe solo los NOMBRES. Es una propuesta con el
 * SÍ de la misma persona y el nivel «Consultar y hacer cambios» (escribe fuera de este chat);
 * auditoría «desde WhatsApp por <persona>» (`copilot_image.sent_to_team`) y traza del turno.
 */

export interface TeamDestination {
  id: string
  kind: 'group' | 'whatsapp'
  value: string
  label: string
}

/** Destinos válidos: grupos y celulares de los avisos, encendidos y con nombre (sin correos). */
export async function teamDestinations(
  deps: Pick<CopilotDeps, 'data'>,
  tenantId: string,
): Promise<TeamDestination[]> {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(aiAlertTargets)
        .where(
          and(
            eq(aiAlertTargets.tenantId, tenantId),
            eq(aiAlertTargets.enabled, true),
            inArray(aiAlertTargets.kind, ['group', 'whatsapp']),
            isNotNull(aiAlertTargets.label),
          ),
        )
        .orderBy(asc(aiAlertTargets.createdAt)),
    { readOnly: true },
  )
  return rows
    .filter((r) => r.label?.trim())
    .map((r) => ({
      id: r.id,
      kind: r.kind as 'group' | 'whatsapp',
      value: r.value,
      label: (r.label ?? '').trim(),
    }))
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/**
 * El destino que nombró la persona (la IA pone el nombre de la lista): igual al nombre; si no, el
 * único cuyo nombre contiene lo dicho o está contenido en ello; si no, el que comparte más palabras.
 * Normalización de texto, no lectura de intención: la intención («envíala a…») la decide la IA.
 */
export function matchDestination(list: TeamDestination[], raw: string): TeamDestination[] {
  const t = fold(raw)
  if (!t) return []
  const exact = list.filter((d) => fold(d.label) === t)
  if (exact.length) return exact
  const within = list.filter((d) => fold(d.label).includes(t) || t.includes(fold(d.label)))
  if (within.length) return within
  const words = new Set(t.split(' ').filter((w) => w.length >= 4))
  const scored = list.map((d) => ({
    d,
    n: fold(d.label)
      .split(' ')
      .filter((w) => words.has(w)).length,
  }))
  const best = Math.max(0, ...scored.map((s) => s.n))
  return best ? scored.filter((s) => s.n === best).map((s) => s.d) : []
}

/** «al grupo *X*» / «a *X* (WhatsApp del equipo)». */
const toDest = (d: TeamDestination) =>
  d.kind === 'group' ? `al grupo ${bold(d.label)}` : `a ${bold(d.label)} (WhatsApp del equipo)`

type Img =
  | { kind: 'preview'; row: ImageRow; key: string }
  | {
      kind: 'listing'
      propertyId: string
      title: string
      position: number
      url: string
      key: string
    }

const thread = (ctx: ActionCtx) => ({
  tenantId: ctx.scope.auth.tenant.id,
  chat: ctx.chat.chat,
  memberId: ctx.member.id,
})

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

async function fromPreview(ctx: ActionCtx, row: ImageRow | null, n?: number) {
  if (!row) return { ok: false as const, reply: `No encuentro tu vista previa ${n ?? ''}.`.trim() }
  if (
    !row.storageKey ||
    (await isExpired(ctx.deps, { tenantId: thread(ctx).tenantId, id: row.id }))
  )
    return { ok: false as const, reply: `La vista previa ${row.number} ya venció y se borró.` }
  return { ok: true as const, img: { kind: 'preview' as const, row, key: `preview:${row.number}` } }
}

async function fromListing(ctx: ActionCtx, propertyId: string | null, ref: unknown, pos: number) {
  const p = await loadProperty(ctx, ref, propertyId)
  if (!p) return { ok: false as const, reply: `¿De cuál apartamento es la foto ${pos}?` }
  const url = p.images[pos - 1]
  if (!url)
    return {
      ok: false as const,
      reply: `${propertyName(p)} tiene ${p.images.length} fotos: dime cuál por su número.`,
    }
  return {
    ok: true as const,
    img: {
      kind: 'listing' as const,
      propertyId: p.id,
      title: propertyName(p),
      position: pos,
      url,
      key: `photo:${p.id}:${pos}`,
    },
  }
}

type Picked = { ok: true; img: Img } | { ok: false; reply: string }

/** Qué imagen se envía: la elegida antes, la vista previa N, la citada, la foto N o la última. */
async function pickImage(ctx: ActionCtx, params: Record<string, unknown>, pinned: string | null) {
  const t = thread(ctx)
  if (pinned?.startsWith('preview:')) {
    const n = num(pinned.slice(8))
    return fromPreview(ctx, n ? await previewByNumber(ctx.deps, t, n) : null, n ?? undefined)
  }
  if (pinned?.startsWith('photo:')) {
    const [, pid, pos] = pinned.split(':')
    return fromListing(ctx, pid ?? null, null, num(pos) ?? 0)
  }
  const n = num(params.preview)
  if (n) return fromPreview(ctx, await previewByNumber(ctx.deps, t, n), n)
  if (ctx.quotedId) {
    const quoted = await previewByMessage(ctx.deps, t, ctx.quotedId)
    if (quoted) return fromPreview(ctx, quoted)
    const sent = await sentPhotoByMessage(ctx.deps, { ...t, messageId: ctx.quotedId })
    if (sent) {
      const p = await loadProperty(ctx, null, sent.propertyId)
      const pos = p ? p.images.indexOf(sent.url) + 1 : 0
      if (p && pos > 0) return fromListing(ctx, p.id, null, pos)
    }
  }
  const photo = num(params.photo)
  if (photo) return fromListing(ctx, null, params.property, photo)
  const last = await latestPreview(ctx.deps, t)
  if (last) return fromPreview(ctx, last)
  return {
    ok: false as const,
    reply: '¿Cuál imagen envío? Dime el número de la vista previa o cítala.',
  } satisfies Picked
}

const imgName = (img: Img) =>
  img.kind === 'preview'
    ? `la vista previa ${img.row.number} (${formatLabel(img.row.aspectRatio, img.row.width, img.row.height)})`
    : `la foto ${img.position} de ${img.title}`

export const sendImageToTeamAction: ActionDef = {
  kind: 'send_image_to_team',
  description:
    'ENVIAR una vista previa (o una foto de un apartamento) a OTRO grupo o número del EQUIPO ya registrado: "target" = el nombre EXACTO de uno de los «Destinos del equipo» del contexto (nunca un número ni un cliente). Sin "preview" ni "photo" = la vista previa citada o la última. "caption": texto que la persona dictó para acompañarla (opcional).',
  params:
    '{"target": "nombre del destino", "preview": 2, "property": "P1", "photo": 3, "caption": "texto"}',
  async prepare(ctx, params): Promise<Prepared> {
    const list = await teamDestinations(ctx.deps, ctx.scope.auth.tenant.id)
    if (!list.length) {
      return refuse(
        'No hay grupos ni números del equipo registrados para enviar imágenes. Un administrador los agrega en Configuración › Notificaciones (avisos al equipo).',
        'not_found',
      )
    }
    // `target_id` solo lo pone el servidor (opción elegida por número: «destino|imagen»).
    const [chosenId, pinned] = String(params.target_id ?? '').split('|')
    const picked = await pickImage(ctx, params, pinned || null)
    if (!picked.ok) return refuse(picked.reply, 'not_found')
    const img = picked.img
    const hits = chosenId
      ? list.filter((d) => d.id === chosenId)
      : matchDestination(list, str(params.target, 120))
    const dest = hits.length === 1 ? hits[0] : null
    if (!dest) {
      const options = (hits.length > 1 ? hits : list).map((d) => ({
        id: `${d.id}|${img.key}`,
        label: d.label,
      }))
      const head =
        hits.length > 1
          ? '¿A cuál de estos destinos la envío?'
          : str(params.target)
            ? 'Ese destino no está registrado. ¿A cuál de los del equipo la envío?'
            : '¿A cuál destino del equipo la envío?'
      return {
        ok: false,
        code: 'validation',
        reply: `${head}\n${options.map((o, i) => `${i + 1}) ${o.label}`).join('\n')}\nRespóndeme con el número.`,
        choice: { action: 'send_image_to_team', params, options, param: 'target_id' },
      }
    }
    const caption = str(params.caption, 1000)
    return {
      ok: true,
      op: {
        kind: 'send_image_to_team',
        payload: {
          targetId: dest.id,
          label: dest.label,
          image:
            img.kind === 'preview'
              ? {
                  kind: 'preview',
                  id: img.row.id,
                  number: img.row.number,
                  storageKey: img.row.storageKey,
                }
              : {
                  kind: 'listing',
                  propertyId: img.propertyId,
                  position: img.position,
                  url: img.url,
                  title: img.title,
                },
          caption,
        },
        summary: [
          `📤 Enviar ${imgName(img)} ${toDest(dest)}`,
          ...(caption ? [`Con el texto: «${caption}»`] : []),
        ],
      },
    }
  },
  async execute(ctx, payload) {
    const tenantId = ctx.scope.auth.tenant.id
    const dest = (await teamDestinations(ctx.deps, tenantId)).find((d) => d.id === payload.targetId)
    if (!dest) throw errors.conflict('ese destino ya no está registrado o está apagado.')
    const image = payload.image as Record<string, unknown>
    let url: string
    let what: string
    if (image.kind === 'preview') {
      if (!image.storageKey || (await isExpired(ctx.deps, { tenantId, id: String(image.id) }))) {
        throw errors.conflict(`la vista previa ${String(image.number)} ya venció.`)
      }
      url = ctx.deps.storage.urlFor(String(image.storageKey))
      what = `la vista previa ${String(image.number)}`
    } else {
      // La foto sigue en la publicación (RLS: solo las de esta inmobiliaria).
      const p = await loadProperty(ctx, null, String(image.propertyId))
      if (!p || p.images[Number(image.position) - 1] !== image.url) {
        throw errors.conflict('las fotos cambiaron desde la propuesta. Pídemelo de nuevo.')
      }
      url = String(image.url)
      what = `la foto ${String(image.position)} de ${String(image.title)}`
    }
    const channel =
      dest.kind === 'group' && !ctx.channel.provider.capabilities.groups
        ? await alertChannel(ctx.deps, tenantId)
        : ctx.channel
    if (!channel) throw errors.conflict('no hay una línea de WhatsApp que pueda escribir a grupos.')
    const caption = [
      String(payload.caption ?? ''),
      `Enviada por ${ctx.member.name} desde el copiloto`,
    ]
      .filter(Boolean)
      .join('\n')
    let messageId: string | null = null
    try {
      messageId = (await channel.provider.sendMedia(dest.value, { url, type: 'image', caption }))
        .messageId
    } catch (err) {
      noteStep('copilot_image_send', 'error', { target_kind: dest.kind, image: image.kind })
      throw err
    }
    noteStep('copilot_image_send', 'ok', { target_kind: dest.kind, image: image.kind })
    await recordInTarget(ctx, channel, dest, {
      messageId,
      caption,
      memory: `${ctx.member.name} envió aquí ${what} desde el copiloto.`,
      attachment:
        image.kind === 'listing'
          ? { type: 'image', url, caption, propertyId: String(image.propertyId) }
          : { type: 'ai_image', url, caption, imageId: String(image.id) },
    })
    await ctx.scope.db.run((tx) =>
      audit(tx, ctx.scope, {
        action: 'copilot_image.sent_to_team',
        entity: 'ai_alert_target',
        entityId: dest.id,
        diff: {
          destination: dest.label,
          kind: dest.kind,
          image: what,
          ...(image.kind === 'listing' ? { propertyId: String(image.propertyId) } : {}),
          caption: Boolean(payload.caption),
        },
      }),
    )
    return `✅ Envié ${what} ${toDest(dest)}.`
  },
}

/**
 * lo enviado queda en el historial del grupo DESTINO si ese grupo ya es un chat del copiloto
 * (Bandeja › Copiloto lo muestra, la IA de ese grupo lo recuerda y, si es una foto de una
 * publicación, citarla allí la reconoce como la original). Un grupo que no usa el copiloto no se
 * convierte en chat del copiloto.
 */
async function recordInTarget(
  ctx: ActionCtx,
  channel: NonNullable<ActionCtx['channel']>,
  dest: TeamDestination,
  a: { messageId: string | null; caption: string; memory: string; attachment: CopilotAttachment },
) {
  if (dest.kind !== 'group' || dest.value === ctx.chat.chat) return
  const tenantId = ctx.scope.auth.tenant.id
  await ctx.deps.data.withSystem(async (tx) => {
    const [known] = await tx
      .select({ id: copilotMessages.id })
      .from(copilotMessages)
      .where(and(eq(copilotMessages.tenantId, tenantId), eq(copilotMessages.chat, dest.value)))
      .limit(1)
    if (!known) return
    await tx.insert(copilotMessages).values({
      tenantId,
      chat: dest.value,
      channelId: channel.row.id,
      direction: 'out',
      memberId: ctx.member.id,
      providerMessageId: a.messageId,
      text: null,
      memoryText: a.memory,
      attachment: a.attachment,
      status: 'sent',
      createdAt: ctx.deps.integrations.clock.now(),
    })
  })
}
