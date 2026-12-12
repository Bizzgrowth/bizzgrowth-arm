import {
  COPILOT_ACTION_KINDS,
  type CopilotActionKind,
  type CopilotChange,
  type CopilotPropertyRef,
  type CopilotProposalOp,
  type CopilotProposalPhoto,
  type CopilotProposalState,
} from '@inmobiliaria/contracts'
import { inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { properties } from '../../db/schema'
import type { SavedPhoto } from './history-media'
import type { MediaRef } from './store'

/*
 * Cada PROPUESTA del copiloto como tarjeta rica en la Bandeja: por operación, el título, los
 * cambios «campo: antes → después» (sin el formato de WhatsApp), el resto del resumen
 * (destinatario, texto, nota), el apartamento enlazado a su ficha y las fotos (agregadas, quitadas
 * o de portada) con su miniatura si existen. Sale del `payload` guardado (inmutable, 0486).
 */

interface StoredOp {
  kind: string
  payload: Record<string, unknown>
  summary?: string[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_PHOTOS = 40

/** Texto del resumen sin las negritas de WhatsApp ni la viñeta. */
const plain = (s: string) =>
  s
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/^\s*•\s*/, '')
    .trim()

const isKind = (k: string): k is CopilotActionKind =>
  (COPILOT_ACTION_KINDS as readonly string[]).includes(k)

export const opsOf = (payload: unknown): StoredOp[] => {
  const ops = (payload as { ops?: unknown } | null)?.ops
  return Array.isArray(ops)
    ? ops.filter(
        (o): o is StoredOp =>
          typeof o === 'object' && o !== null && typeof (o as StoredOp).kind === 'string',
      )
    : []
}

/** Ids de fotos de WhatsApp, URLs de fotos y apartamentos que mencionan las propuestas. */
export function proposalRefs(payloads: unknown[]) {
  const media: string[] = []
  const urls: string[] = []
  const props: string[] = []
  for (const op of payloads.flatMap(opsOf)) {
    const p = op.payload ?? {}
    if (typeof p.propertyId === 'string' && UUID_RE.test(p.propertyId)) props.push(p.propertyId)
    for (const m of (p.media as MediaRef[] | undefined) ?? []) if (m?.id) media.push(m.id)
    for (const u of (p.urls as unknown[] | undefined) ?? []) if (typeof u === 'string') urls.push(u)
  }
  return { media, urls, props }
}

export async function propertyRefs(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)]
  if (!unique.length) return new Map<string, CopilotPropertyRef>()
  const rows = await tx
    .select({ id: properties.id, title: properties.title })
    .from(properties)
    .where(inArray(properties.id, unique))
  return new Map(rows.map((r) => [r.id, { id: r.id, title: r.title }]))
}

function split(summary: string[]): { title: string; changes: CopilotChange[]; lines: string[] } {
  const [first = '', ...rest] = summary
  const changes: CopilotChange[] = []
  const lines: string[] = []
  for (const raw of rest) {
    const line = plain(raw)
    const m = /^([^:\n]{1,200}):\s(.*?)\s→\s(.+)$/s.exec(line)
    if (m?.[1] && m[2] !== undefined && m[3]) {
      changes.push({ label: m[1], before: m[2].slice(0, 4000), after: m[3].slice(0, 4000) })
    } else if (line) lines.push(line.slice(0, 4000))
  }
  // Una sola línea «Estado de X: antes → después» (leads, propietario): el título ES el cambio.
  const one = /^(.{1,200}?):\s(.*?)\s→\s(.+)$/s.exec(plain(first))
  if (!rest.length && one?.[1] && one[2] !== undefined && one[3]) {
    return { title: one[1], changes: [{ label: 'Cambio', before: one[2], after: one[3] }], lines }
  }
  return {
    title: plain(first).slice(0, 500),
    changes: changes.slice(0, 60),
    lines: lines.slice(0, 60),
  }
}

function photosOf(
  op: StoredOp,
  state: CopilotProposalState,
  ctx: { saved: Map<string, SavedPhoto>; byUrl: Map<string, SavedPhoto> },
): CopilotProposalPhoto[] {
  const p = op.payload ?? {}
  if (op.kind === 'add_photos') {
    return ((p.media as MediaRef[] | undefined) ?? []).slice(0, MAX_PHOTOS).map((m, i) => {
      const saved = ctx.saved.get(m.id)
      return {
        n: i + 1,
        role: p.cover === true && i === 0 ? 'cover' : 'add',
        url: saved?.url ?? null,
        thumbUrl: saved?.thumbUrl ?? null,
        // Sin guardar: aún espera el SÍ, o nunca se guardó (cancelada, vencida, falló la descarga).
        state: saved
          ? saved.url
            ? 'saved'
            : 'removed'
          : state === 'pending'
            ? 'pending'
            : 'discarded',
      }
    })
  }
  if (op.kind === 'remove_photos' || op.kind === 'set_cover') {
    const urls = ((p.urls as unknown[] | undefined) ?? []).filter(
      (u): u is string => typeof u === 'string',
    )
    const nums = ((p.positions ?? p.order) as number[] | undefined) ?? []
    return urls.slice(0, MAX_PHOTOS).map((u, i) => {
      const photo = ctx.byUrl.get(u)
      const remove = op.kind === 'remove_photos'
      return {
        n: Number.isInteger(nums[i]) && (nums[i] ?? 0) > 0 ? (nums[i] as number) : i + 1,
        role: remove ? 'remove' : 'cover',
        url: photo?.url ?? null,
        thumbUrl: photo?.thumbUrl ?? null,
        state: remove && state === 'applied' ? 'removed' : photo?.url ? 'saved' : 'removed',
      }
    })
  }
  return []
}

/** Operaciones de una propuesta como tarjeta. */
export function proposalOps(
  payload: unknown,
  state: CopilotProposalState,
  ctx: {
    saved: Map<string, SavedPhoto>
    byUrl: Map<string, SavedPhoto>
    props: Map<string, CopilotPropertyRef>
  },
): CopilotProposalOp[] {
  return opsOf(payload)
    .filter((op) => isKind(op.kind))
    .slice(0, 20)
    .map((op) => {
      const pid = op.payload?.propertyId
      return {
        kind: op.kind as CopilotActionKind,
        ...split((op.summary ?? []).filter((l): l is string => typeof l === 'string')),
        property: typeof pid === 'string' ? (ctx.props.get(pid) ?? null) : null,
        photos: photosOf(op, state, ctx),
      }
    })
}
