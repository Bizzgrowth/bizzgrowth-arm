import { and, eq, isNull } from 'drizzle-orm'
import { whatsappChannels } from '../../db/schema'
import type { GroupParticipant } from '../../integrations/whatsapp'
import { lidFromJid } from '../../integrations/whatsapp/identity'
import { auditSystem } from '../../lib/audit'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { logStep } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'

/*
 * — LID PROPIO DE LA LÍNEA. En los grupos WhatsApp menciona
 * por LID; con `whatsapp_channels.self_lid` vacío la mención a @horizonte no despertaba al copiloto
 * (`copilot_ignored not_addressed`): la línea nunca había escrito en ese grupo. Verificado en
 * Evolution 2.3.8: `/group/participants` da solo `id` (…@lid), `username`, `name` e `imgUrl`;
 * `/chat/fetchProfile` con el número de la línea da su `username` y su foto. El participante con el
 * MISMO `username` (único en WhatsApp) es la línea; sin `username`, el que tiene la misma foto (el
 * id de la imagen en la URL), solo si es UNO.
 *
 * Se intenta cuando un grupo recibe el tema copiloto y cuando llega una mención o cita en un grupo
 * con el LID vacío; una vez por línea y grupo cada `RETRY_MS` (nunca en cada mensaje). Se anota
 * solo si está vacío (auditado) y nunca se pisa uno distinto (`self_lid_conflict` en el monitor).
 * Si no se puede: `self_lid_unresolved` en el monitor y aviso al admin en el panel (members.ts).
 * Sigue valiendo aprender del `fromMe` de la línea y de la cita a un mensaje del copiloto (gate.ts).
 */

const RETRY_MS = 30 * 60_000
const lastTry = new Map<string, number>()

export type SelfLidOutcome =
  | 'known'
  | 'resolved'
  | 'conflict'
  | 'ambiguous'
  | 'unresolved'
  | 'skipped'
  | 'unsupported'

type Deps = Pick<PipelineDeps, 'data' | 'logger' | 'integrations'>

/** Id de la imagen de perfil en su URL (`…/473402561_123_n.jpg?oh=…` → `473402561_123_n.jpg`). */
export function pictureId(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? null
  } catch {
    return null
  }
}

/** El participante que es la línea (o por qué no se sabe). Pura: se prueba sin proveedor. */
export function pickSelf(
  profile: { username?: string | null; pictureUrl: string | null },
  participants: GroupParticipant[],
): { lid: string; by: 'username' | 'picture' } | { lid: null; why: 'ambiguous' | 'no_match' } {
  const withLid = participants.flatMap((p) => {
    const lid = lidFromJid(p.id)
    return lid ? [{ ...p, lid }] : []
  })
  if (profile.username) {
    const same = withLid.filter((p) => p.username === profile.username)
    if (same.length === 1 && same[0]) return { lid: same[0].lid, by: 'username' }
    if (same.length > 1) return { lid: null, why: 'ambiguous' }
  }
  const pic = pictureId(profile.pictureUrl)
  if (pic) {
    const same = withLid.filter((p) => pictureId(p.imgUrl) === pic)
    if (same.length === 1 && same[0]) return { lid: same[0].lid, by: 'picture' }
    if (same.length > 1) return { lid: null, why: 'ambiguous' }
  }
  return { lid: null, why: 'no_match' }
}

const maskGroup = (g: string) => `…${g.replace(/@g\.us$/, '').slice(-4)}@g.us`

/**
 * Anota el LID de la línea si está vacío (auditado). Si ya tiene uno DISTINTO no lo cambia y lo
 * deja en el monitor (`self_lid_conflict`). Lo usan también el `fromMe` y la cita (gate.ts).
 */
export async function saveSelfLid(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  a: { tenantId: string; channelId: string; lid: string; source: string },
): Promise<'resolved' | 'known' | 'conflict'> {
  const outcome = await deps.data.withSystem(async (tx) => {
    const updated = await tx
      .update(whatsappChannels)
      .set({ selfLid: a.lid })
      .where(and(eq(whatsappChannels.id, a.channelId), isNull(whatsappChannels.selfLid)))
      .returning({ id: whatsappChannels.id })
    if (updated.length) {
      await auditSystem(tx, {
        tenantId: a.tenantId,
        actorType: 'system',
        action: 'whatsapp_channel.self_lid_learned',
        entity: 'whatsapp_channel',
        entityId: a.channelId,
        diff: { source: a.source, lid: `…${a.lid.slice(-4)}` },
      })
      return 'resolved' as const
    }
    const [row] = await tx
      .select({ lid: whatsappChannels.selfLid })
      .from(whatsappChannels)
      .where(eq(whatsappChannels.id, a.channelId))
    return row?.lid && row.lid !== a.lid ? ('conflict' as const) : ('known' as const)
  })
  if (outcome === 'conflict') {
    deps.logger.warn(
      { copilot: true, channelId: a.channelId },
      'copiloto: LID de la línea distinto',
    )
    await logStep(deps, {
      tenantId: a.tenantId,
      step: 'copilot_error',
      status: 'error',
      details: {
        code: 'self_lid_conflict',
        stage: 'self_lid',
        source: a.source,
        channelId: a.channelId,
      },
    })
  }
  return outcome
}

/** Resuelve el LID propio de la línea en un grupo si aún no se conoce (ver arriba). */
export async function ensureSelfLid(
  deps: Deps,
  channel: ResolvedChannel | null,
  a: { tenantId: string; group: string; label?: string | null; force?: boolean },
): Promise<SelfLidOutcome> {
  const provider = channel?.provider
  if (channel?.row.provider !== 'evolution' || !provider?.groupParticipants) {
    return 'unsupported'
  }
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ phone: whatsappChannels.phoneNumber, lid: whatsappChannels.selfLid })
        .from(whatsappChannels)
        .where(eq(whatsappChannels.id, channel.row.id)),
    { readOnly: true },
  )
  if (row?.lid) return 'known'
  const key = `${channel.row.id}|${a.group}`
  const now = deps.integrations.clock.now().getTime()
  if (!a.force && now - (lastTry.get(key) ?? -Infinity) < RETRY_MS) return 'skipped'
  lastTry.set(key, now)
  const fail = async (why: string): Promise<SelfLidOutcome> => {
    await logStep(deps, {
      tenantId: a.tenantId,
      step: 'copilot_error',
      status: 'error',
      details: {
        code: 'self_lid_unresolved',
        stage: 'self_lid',
        reason: why,
        group: maskGroup(a.group),
        groupLabel: a.label ?? null,
        channelId: channel.row.id,
      },
    })
    return why === 'ambiguous' ? 'ambiguous' : 'unresolved'
  }
  if (!row?.phone || !provider.contactProfile) return fail('no_line_phone')
  let profile: { username?: string | null; pictureUrl: string | null } | null
  let participants: GroupParticipant[]
  try {
    profile = await provider.contactProfile(row.phone)
    participants = await provider.groupParticipants(a.group)
  } catch {
    return fail('provider_error')
  }
  if (!profile) return fail('no_profile')
  const pick = pickSelf(profile, participants)
  if (!('by' in pick)) return fail(pick.why)
  const saved = await saveSelfLid(deps, {
    tenantId: a.tenantId,
    channelId: channel.row.id,
    lid: pick.lid,
    source: `participants_${pick.by}`,
  })
  return saved
}

/** Solo pruebas: olvida los intentos recientes. */
export const resetSelfLidAttempts = () => lastTry.clear()
