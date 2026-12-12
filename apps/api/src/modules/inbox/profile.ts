import type { ChannelType, ContactProfile } from '@inmobiliaria/contracts'
import { count, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { appointments, contactAvatars, leads, users } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import type { ContactProfileInfo } from '../../integrations/whatsapp'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { conversationRoute } from '../messaging/conversation-route'
import { resolveChannel } from '../whatsapp/channels'
import { attachmentCounts } from './attachments'
import {
  applyContactPicture,
  contactAddress,
  downloadPicture,
  type Picture,
  pictureDataUrl,
  pictureHash,
  requestContactAvatar,
} from './avatar'
import { avatarPath, avatarVersion, roleSeesAvatar } from './avatar-url'
import { contactIdentity, findBlock } from './blocks'
import { cleanHandle, saveContactHandle } from './contact-handle'
import * as repo from './repo'
import { filtersOf } from './service'

/*
 * Perfil del contacto (panel lateral, como WhatsApp). Lo que da cada vía:
 *  - QR (Evolution): nombre de perfil, info/estado, foto y, si es cuenta de empresa, descripción,
 *    correo y web (`/chat/fetchProfile`, `/chat/fetchBusinessProfile`).
 *  - API de Meta: solo el nombre del perfil (llega en cada webhook; es el nombre del lead).
 *  - Instagram: `@usuario` y nombre (los guarda el pipeline al primer mensaje).
 *  - Messenger: nombre.
 * El proveedor se consulta en vivo con un tiempo máximo corto; si no responde se muestra lo del
 * CRM. Teléfono, usuario y correo salen con la redacción por rol (FIELD_POLICY).
 * Foto: la GUARDADA (`/v1/inbox/:id/avatar`, ver `avatar.ts`); la que trae esta consulta
 * se aprovecha para guardarla o refrescarla, y mientras la primera conversión no termina viaja
 * como data URL (el navegador nunca habla con la CDN de WhatsApp). Quien ve los contactos
 * enmascarados no recibe foto (ni se descarga).
 */

type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data' | 'logger' | 'storage'>

const PROFILE_TIMEOUT_MS = 6000

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))])
}

type Stored = { status: string; hash: string | null; thumb: string | null; full: string | null }

/**
 * Foto para el visor: la guardada si es la misma que acaba de dar el proveedor (o si el proveedor
 * no respondió); si cambió o aún se convierte, la recién descargada; sin foto en el perfil, nada.
 */
function pictureFor(
  id: string,
  stored: Stored | null,
  info: ContactProfileInfo | null,
  live: Picture | null,
): string | null {
  if (info && !info.pictureUrl) return null
  const saved = stored?.full ? avatarPath(id, 'full', avatarVersion(stored.full)) : null
  if (!live) return saved
  const same = stored?.status === 'ready' && stored.hash === pictureHash(live)
  return same && saved ? saved : pictureDataUrl(live)
}

export async function contactProfile(
  deps: Deps,
  scope: Scope,
  id: string,
): Promise<ContactProfile> {
  const tenantId = scope.auth.tenant.id
  const base = await scope.db.read(async (tx) => {
    const row = await repo.inboxRow(tx, id, filtersOf(scope))
    if (!row) throw errors.notFound('Conversación')
    const [lead] = await tx.select().from(leads).where(eq(leads.id, row.c.leadId))
    if (!lead) throw errors.notFound('Conversación')
    const identity = contactIdentity(lead)
    const block = identity
      ? await findBlock(tx, tenantId, identity.channel, identity.contactId)
      : null
    const [by] = block?.blockedBy
      ? await tx.select({ name: users.fullName }).from(users).where(eq(users.id, block.blockedBy))
      : []
    const [appts] = await tx
      .select({ n: count() })
      .from(appointments)
      .where(eq(appointments.leadId, lead.id))
    const route = lead.channel === 'whatsapp' ? await conversationRoute(tx, row.c) : null
    const [avatar] = await tx
      .select({
        status: contactAvatars.status,
        hash: contactAvatars.sourceHash,
        thumb: contactAvatars.thumbKey,
        full: contactAvatars.fullKey,
      })
      .from(contactAvatars)
      .where(eq(contactAvatars.leadId, lead.id))
    return {
      avatar: avatar ?? null,
      row,
      lead,
      block,
      blockedBy: by?.name ?? null,
      appointments: appts?.n ?? 0,
      route,
      counts: await attachmentCounts(tx, id),
    }
  })
  const { lead, route } = base
  const channel = lead.channel as ChannelType
  const provider = route?.active?.provider ?? null
  const seesPicture = roleSeesAvatar(scope.auth.role)
  let info: ContactProfileInfo | null = null
  let live: Picture | null = null
  // teléfono o, si WhatsApp lo ocultó, el LID (también da foto y nombre).
  const address = contactAddress(lead)
  if (channel === 'whatsapp' && provider === 'evolution' && route?.active && address) {
    const resolved = await resolveChannel(deps, tenantId, {
      channelId: route.active.id,
      channelType: 'whatsapp',
    })
    if (resolved?.provider.contactProfile) {
      try {
        info = await withTimeout(resolved.provider.contactProfile(address), PROFILE_TIMEOUT_MS)
      } catch (err) {
        deps.logger.warn({ err: errorMessage(err), tenantId }, 'perfil del contacto no disponible')
      }
    }
    // el @usuario que entrega nuestra Evolution se guarda en el contacto.
    if (info?.username) {
      await saveContactHandle(deps, tenantId, lead.id, info.username).catch((err) =>
        deps.logger.warn({ err: errorMessage(err), tenantId }, 'no se pudo guardar el @usuario'),
      )
    }
    // se aprovecha la consulta para guardar o refrescar la foto (sin bajarla dos veces).
    if (info && seesPicture) {
      live = await downloadPicture(deps, info.pictureUrl)
      await applyContactPicture(deps, tenantId, lead.id, info.pictureUrl, live).catch((err) =>
        deps.logger.warn({ err: errorMessage(err), tenantId }, 'no se pudo guardar la foto'),
      )
    } else if (info) {
      await requestContactAvatar(deps, tenantId, lead.id)
    }
  } else if ((channel === 'instagram' || channel === 'messenger') && seesPicture) {
    // Instagram/Messenger dan la foto por la Graph API: en segundo plano (deduplicado, cada
    // 3 días); el perfil muestra la guardada.
    await requestContactAvatar(deps, tenantId, lead.id)
  }
  const avatar = base.avatar
  const thumb = avatar?.thumb && !(info && !info.pictureUrl) ? avatar.thumb : null
  const source: ContactProfile['source'] = info
    ? 'evolution'
    : channel === 'whatsapp'
      ? provider === 'meta'
        ? 'meta'
        : 'crm'
      : channel
  const business =
    info?.isBusiness && (info.description || info.email || info.website)
      ? { description: info.description, email: info.email, website: info.website }
      : null
  return {
    conversationId: id,
    leadId: lead.id,
    channel,
    source,
    name: lead.name,
    // El nombre de perfil en vivo (Evolution solo lo da para algunas cuentas); si no, el que
    // WhatsApp mandó con su último mensaje (pushName guardado en `profile_name`).
    profileName:
      info?.name ??
      lead.profileName ??
      (channel !== 'whatsapp' || provider === 'meta' ? lead.name : null),
    phone: lead.phone,
    hiddenNumber: !!lead.phone?.startsWith('+lid') || (!lead.phone && !!lead.whatsappLid),
    channelHandle: cleanHandle(info?.username) ?? lead.channelHandle,
    about: info?.about ?? null,
    isBusiness: info?.isBusiness ?? null,
    business,
    picture: seesPicture ? pictureFor(id, avatar, info, live) : null,
    avatarUrl: seesPicture && thumb ? avatarPath(id, 'thumb', avatarVersion(thumb)) : null,
    blocked: base.block
      ? {
          at: base.block.createdAt.toISOString(),
          byName: base.blockedBy,
          providerSynced: base.block.providerSynced,
        }
      : null,
    blockScope:
      channel === 'whatsapp' && (provider === 'evolution' || provider === 'meta')
        ? 'provider'
        : 'crm',
    counts: { ...base.counts, appointments: base.appointments },
  }
}
