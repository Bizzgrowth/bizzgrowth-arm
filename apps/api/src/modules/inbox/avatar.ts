import { createHash } from 'node:crypto'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { contactAvatars, conversations, leads } from '../../db/schema'
import { errorMessage, readLimited, UpstreamError } from '../../integrations/http'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../../integrations/runtime'
import { ProviderError } from '../../integrations/whatsapp/types'
import { publishEvent } from '../../realtime/hub'
import { conversationRoute } from '../messaging/conversation-route'
import { botCtx } from '../messaging/store'
import { resolveChannel } from '../whatsapp/channels'
import { AVATAR_FOLDER, keysOf } from './avatar-cleanup'
import { saveContactHandle } from './contact-handle'

/*
 * Foto de perfil del contacto guardada en NUESTRO almacenamiento (CANALES-Y-BANDEJA.md
 * §17). El enlace del CDN de WhatsApp caduca en días y el navegador del asesor no debe hablar con
 * terceros: la API descarga la foto (≤ 256 KB, solo `https` de la CDN de Meta), la guarda
 * privada en `<tenant>/contact-avatars/<lead>/` y el servicio `media` crea la miniatura (128 px) y
 * la grande (≤ 640 px) en WebP (`media-worker/avatar.ts`).
 *
 * Cuándo se consulta (nunca en la petición del cliente de WhatsApp: trabajo `contact-avatar` de
 * pg-boss, concurrencia 2 en la API):
 *  - al recibir un mensaje de un contacto sin foto o con foto consultada hace más de 3 días;
 *  - al crear un chat desde «Nuevo chat»;
 *  - al abrir «Info. del contacto» (la API ya consulta el perfil: se reutiliza esa foto).
 * Deduplicación por contacto: `requested_at` (un encolado cada 10 min como mucho) y la huella
 * SHA-256 (si la foto no cambió, solo se anota `checked_at`). Sin foto o privada → se borra la
 * guardada (vuelven las iniciales). La dan Evolution (QR) y, desde Instagram y Messenger
 * (Graph API con el token del canal, si la app tiene el permiso); Meta Cloud API no la entrega.
 */

export type AvatarDeps = Pick<
  AppDeps,
  'env' | 'cipher' | 'integrations' | 'data' | 'logger' | 'storage'
>

/** Una foto consultada hace menos de esto no se vuelve a pedir al recibir mensajes. */
export const AVATAR_REFRESH_MS = 3 * 24 * 3600_000
/** Como mucho un encolado por contacto en este intervalo. */
export const AVATAR_DEDUP_MS = 10 * 60_000
const PROFILE_TIMEOUT_MS = 6000
const PICTURE_MAX_BYTES = 256 * 1024
/**
 * CDN de donde se aceptan fotos: `*.whatsapp.net`,
 * `*.fbcdn.net`, `*.cdninstagram.com` y, exacto, `platform-lookaside.fbsbx.com` (el enlace de
 * Messenger, que redirige a `*.fbcdn.net`). Cada redirección se vuelve a comprobar.
 */
const PICTURE_HOST =
  /(^|\.)whatsapp\.net$|(^|\.)fbcdn\.net$|(^|\.)cdninstagram\.com$|^platform-lookaside\.fbsbx\.com$/i
const PICTURE_MAX_REDIRECTS = 3
const PICTURE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export interface Picture {
  data: Uint8Array
  mime: string
}

/** Carpeta privada de las fotos de un contacto. */
export const avatarPrefix = (tenantId: string, leadId: string) =>
  `${tenantId}/${AVATAR_FOLDER}/${leadId}/`

export const pictureHash = (p: Picture) => createHash('sha256').update(p.data).digest('hex')

export const pictureDataUrl = (p: Picture) =>
  `data:${p.mime};base64,${Buffer.from(p.data).toString('base64')}`

const allowedPictureUrl = (raw: string, base?: URL): URL | null => {
  try {
    const u = new URL(raw, base)
    return u.protocol === 'https:' && PICTURE_HOST.test(u.hostname) ? u : null
  } catch {
    return null
  }
}

/**
 * Descarga la foto del CDN de WhatsApp/Meta (null si la URL no es de allí, redirige fuera, pasa
 * de {@link PICTURE_MAX_BYTES} o no es JPEG/PNG/WebP). Las redirecciones se siguen a mano.
 */
export async function downloadPicture(
  deps: Pick<AppDeps, 'integrations'>,
  url: string | null,
): Promise<Picture | null> {
  let current = url ? allowedPictureUrl(url) : null
  try {
    for (let hop = 0; current && hop <= PICTURE_MAX_REDIRECTS; hop++) {
      const res = await deps.integrations.fetch(current.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      })
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined)
        const next = res.headers.get('location')
        current = next ? allowedPictureUrl(next, current) : null
        continue
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined)
        return null
      }
      const declared = Number(res.headers.get('content-length') ?? '')
      if (Number.isFinite(declared) && declared > PICTURE_MAX_BYTES) {
        await res.body?.cancel().catch(() => undefined)
        return null
      }
      const mime = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
      if (!mime || !PICTURE_EXT[mime]) {
        await res.body?.cancel().catch(() => undefined)
        return null
      }
      const data = await readLimited(
        res,
        PICTURE_MAX_BYTES,
        () => new UpstreamError('Foto de perfil', 413, 'Foto de perfil demasiado grande'),
      )
      return { data, mime }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Pide (en segundo plano) consultar la foto de un contacto si hace falta: sin consultar o
 * consultada hace más de {@link AVATAR_REFRESH_MS}, y no pedida en los últimos
 * {@link AVATAR_DEDUP_MS}. Nunca lanza (no debe frenar la recepción de mensajes).
 */
export async function requestContactAvatar(
  deps: Pick<AppDeps, 'data' | 'integrations' | 'logger'>,
  tenantId: string,
  leadId: string,
): Promise<boolean> {
  try {
    const now = deps.integrations.clock.now()
    const fresh = new Date(now.getTime() - AVATAR_REFRESH_MS).toISOString()
    const recent = new Date(now.getTime() - AVATAR_DEDUP_MS).toISOString()
    const claimed = await deps.data.withTenant(botCtx(tenantId), (tx) =>
      tx
        .insert(contactAvatars)
        .values({ tenantId, leadId, requestedAt: now })
        .onConflictDoUpdate({
          target: contactAvatars.leadId,
          set: { requestedAt: now },
          setWhere: sql`(${contactAvatars.requestedAt} is null or ${contactAvatars.requestedAt} < ${recent}::timestamptz)
            and (${contactAvatars.checkedAt} is null or ${contactAvatars.checkedAt} < ${fresh}::timestamptz)`,
        })
        .returning({ id: contactAvatars.id }),
    )
    if (claimed.length === 0) return false
    await deps.integrations.queue.send(
      JOB_NAMES.contactAvatar,
      { tenantId, leadId },
      { singletonKey: `${tenantId}:${leadId}` },
    )
    return true
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'no se pudo pedir la foto del contacto')
    return false
  }
}

type AvatarRow = typeof contactAvatars.$inferSelect

async function avatarRow(tx: Tx, leadId: string): Promise<AvatarRow | null> {
  const [row] = await tx.select().from(contactAvatars).where(eq(contactAvatars.leadId, leadId))
  return row ?? null
}

/** Solo se anota la consulta (y se libera la deduplicación). */
async function markChecked(deps: AvatarDeps, tenantId: string, leadId: string, at: Date | null) {
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .insert(contactAvatars)
      .values({ tenantId, leadId, checkedAt: at })
      .onConflictDoUpdate({
        target: contactAvatars.leadId,
        set: at ? { checkedAt: at, requestedAt: null } : { requestedAt: null },
      }),
  )
}

async function deleteFiles(deps: AvatarDeps, keys: string[]) {
  for (const key of keys) await deps.storage.delete(key).catch(() => undefined)
}

/** El contacto quitó su foto (o es privada): se borra la guardada y vuelven las iniciales. */
async function removeAvatar(deps: AvatarDeps, tenantId: string, leadId: string, now: Date) {
  const removed = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const row = await avatarRow(tx, leadId)
    if (!row) {
      await tx.insert(contactAvatars).values({ tenantId, leadId, checkedAt: now })
      return []
    }
    await tx
      .update(contactAvatars)
      .set({
        status: 'none',
        sourceHash: null,
        sourceKey: null,
        thumbKey: null,
        fullKey: null,
        checkedAt: now,
        requestedAt: null,
      })
      .where(eq(contactAvatars.id, row.id))
    const keys = keysOf(row)
    if (row.thumbKey) await publishEvent(tx, tenantId, 'conversation.avatar', { leadId })
    return keys
  })
  await deleteFiles(deps, removed)
}

export type ApplyResult = 'stored' | 'unchanged' | 'removed' | 'skipped'

/**
 * Aplica lo que dijo el proveedor: `pictureUrl` null = sin foto (se borra la guardada). Con foto:
 * si la huella es la misma no se reescribe nada; si cambió, se guarda el original y se encola su
 * conversión (la miniatura anterior se sigue mostrando hasta que la nueva esté lista).
 * `prefetched` = la foto ya descargada (perfil del contacto) para no bajarla dos veces.
 */
export async function applyContactPicture(
  deps: AvatarDeps,
  tenantId: string,
  leadId: string,
  pictureUrl: string | null,
  prefetched?: Picture | null,
): Promise<ApplyResult> {
  const now = deps.integrations.clock.now()
  if (!pictureUrl) {
    await removeAvatar(deps, tenantId, leadId, now)
    return 'removed'
  }
  const picture = prefetched ?? (await downloadPicture(deps, pictureUrl))
  if (!picture) {
    // Falla de red o respuesta rara del CDN: se reintentará en el próximo mensaje.
    await markChecked(deps, tenantId, leadId, null)
    return 'skipped'
  }
  const hash = pictureHash(picture)
  const current = await deps.data.withTenant(botCtx(tenantId), (tx) => avatarRow(tx, leadId))
  if (
    current?.sourceHash === hash &&
    (current.status === 'ready' || current.status === 'processing')
  ) {
    await markChecked(deps, tenantId, leadId, now)
    return 'unchanged'
  }
  const key = `${avatarPrefix(tenantId, leadId)}${hash.slice(0, 16)}-source.${PICTURE_EXT[picture.mime]}`
  await deps.storage.put(key, picture.data, picture.mime)
  const values = {
    status: 'processing',
    sourceHash: hash,
    sourceKey: key,
    checkedAt: now,
    requestedAt: null,
  } as const
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .insert(contactAvatars)
      .values({ tenantId, leadId, ...values })
      .onConflictDoUpdate({ target: contactAvatars.leadId, set: values }),
  )
  // Un original anterior que no llegó a convertirse ya no sirve.
  if (current?.sourceKey && current.sourceKey !== key) await deleteFiles(deps, [current.sourceKey])
  await deps.integrations.queue.send(
    MEDIA_JOB_NAMES.avatar,
    { tenantId, leadId, hash },
    { singletonKey: `${leadId}:${hash}` },
  )
  return 'stored'
}

const TIMED_OUT = Symbol('timeout')
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<typeof TIMED_OUT>((r) => {
    timer = setTimeout(() => r(TIMED_OUT), ms)
  })
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer))
}

/**
 * Dirección del contacto en Evolution: teléfono o, si WhatsApp lo ocultó (`addressingMode: lid`
 * sin `remoteJidAlt`, p. ej. tras volver a vincular el QR), su LID (`+lid<n>` → `<n>@lid` en
 * `integrations/whatsapp/phone.ts`; Evolution 2.3.7 resuelve foto y nombre por LID). El BSUID es
 * de Meta, que no da foto.
 */
export const contactAddress = (lead: { phone: string | null; whatsappLid: string | null }) =>
  lead.phone ?? (lead.whatsappLid ? `+lid${lead.whatsappLid}` : null)

/** Vías cuyo proveedor puede dar la foto: QR (Evolution) e Instagram/Messenger. */
type PictureRoute = { channelId: string; channelType: 'whatsapp' | 'instagram' | 'messenger' }

async function pictureRoute(
  tx: Tx,
  tenantId: string,
  lead: typeof leads.$inferSelect,
): Promise<{ route: PictureRoute; address: string } | null> {
  const [conv] = await tx
    .select({ id: conversations.id, lastInboundChannelId: conversations.lastInboundChannelId })
    .from(conversations)
    .where(and(eq(conversations.leadId, lead.id), eq(conversations.tenantId, tenantId)))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1)
  if (lead.channel === 'instagram' || lead.channel === 'messenger') {
    // IGSID/PSID: solo los entiende la cuenta o página por la que escribió.
    const channelId = conv?.lastInboundChannelId ?? lead.contactChannelId
    return channelId && lead.channelUserId
      ? { route: { channelId, channelType: lead.channel }, address: lead.channelUserId }
      : null
  }
  if (lead.channel !== 'whatsapp' || !conv) return null
  const active = (await conversationRoute(tx, conv))?.active
  const address = contactAddress(lead)
  // La API de Meta (Cloud API) no da la foto; el BSUID tampoco sirve para pedirla.
  return active?.provider === 'evolution' && address
    ? { route: { channelId: active.id, channelType: 'whatsapp' }, address }
    : null
}

/**
 * Trabajo `contact-avatar`: consulta el perfil del contacto en su vía y aplica la foto.
 * Instagram (User Profile API, `profile_pic`) y Messenger (`/{psid}?fields=profile_pic`) dan la
 * foto si la app tiene el permiso y la persona escribió; sin permiso o sin token: iniciales, se
 * anota la consulta (otra en 3 días) y no se borra lo guardado.
 */
export async function refreshContactAvatar(
  deps: AvatarDeps,
  job: { tenantId: string; leadId: string },
): Promise<ApplyResult | 'unsupported'> {
  const { tenantId, leadId } = job
  const now = () => deps.integrations.clock.now()
  const found = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId))
    return lead ? { lead, target: await pictureRoute(tx, tenantId, lead) } : null
  })
  if (!found) return 'skipped'
  const resolved = found.target ? await resolveChannel(deps, tenantId, found.target.route) : null
  if (!found.target || !resolved?.provider.contactProfile) {
    // La vía no entrega fotos (Meta Cloud API) o el canal ya no está conectado: iniciales.
    await markChecked(deps, tenantId, leadId, now())
    return 'unsupported'
  }
  let info: Awaited<ReturnType<NonNullable<typeof resolved.provider.contactProfile>>>
  try {
    const res = await withDeadline(
      resolved.provider.contactProfile(found.target.address),
      PROFILE_TIMEOUT_MS,
    )
    if (res === TIMED_OUT) throw new Error('el proveedor no respondió a tiempo')
    info = res
  } catch (err) {
    if (err instanceof ProviderError && NO_ACCESS.has(err.code)) {
      // Sin permiso, sin consentimiento o token vencido: iniciales, sin error y sin borrar nada.
      deps.logger.info({ err: err.message, tenantId }, 'foto del contacto sin permiso en la vía')
      await markChecked(deps, tenantId, leadId, now())
      return 'unsupported'
    }
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'foto del contacto no disponible')
    await markChecked(deps, tenantId, leadId, null)
    return 'skipped'
  }
  // el mismo perfil trae el @usuario (Evolution propio): se guarda de paso.
  if (info?.username) {
    await saveContactHandle(deps, tenantId, leadId, info.username).catch((err) =>
      deps.logger.warn({ err: errorMessage(err), tenantId }, 'no se pudo guardar el @usuario'),
    )
  }
  return applyContactPicture(deps, tenantId, leadId, info?.pictureUrl ?? null)
}

/** Errores del proveedor que significan «esta app no puede ver la foto» (no se reintenta). */
const NO_ACCESS = new Set<ProviderError['code']>(['unsupported', 'invalid_credentials'])
