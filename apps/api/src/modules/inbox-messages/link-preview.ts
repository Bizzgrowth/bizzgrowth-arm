import { randomUUID } from 'node:crypto'
import {
  firstLinkOf,
  type LinkPreview,
  type Message,
  sniffImageMime,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { messages } from '../../db/schema'
import { EXT_BY_MIME } from '../../integrations/storage'
import { safeStoredImage } from '../../lib/image-safety'
import type { Scope } from '../../lib/scope'
import { readDetails } from '../messaging/rich-message'
import { botCtx } from '../messaging/store'
import { targetPolicyFromEnv } from '../webhooks-out/ssrf'
import { loadMessage } from './actions'
import { decorateOne } from './decorate'
import { safeFetch } from './safe-fetch'

/*
 * Vista previa del primer enlace de un mensaje. La pide la Bandeja al mostrar el mensaje;
 * la obtiene el SERVIDOR (nunca el navegador del asesor: no filtra su IP ni deja rastrear) con la
 * protección SSRF de `safe-fetch.ts`, una sola vez por mensaje (queda en `details`). Solo enlaces
 * que ESTÁN en el mensaje (no una URL cualquiera). Del HTML solo se leen título, descripción,
 * sitio e imagen (`og:*` / `<title>`), como TEXTO: nada del sitio se pinta como HTML. La imagen
 * se descarga (≤ 1 MB), se valida por su firma, se le quitan los metadatos y se guarda PRIVADA.
 */

type Deps = Pick<AppDeps, 'env' | 'storage' | 'logger' | 'data'>

const HTML_MAX = 512 * 1024
const IMAGE_MAX = 1024 * 1024
const TIMEOUT = 5_000

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()

function metaContent(html: string, names: string[]): string | null {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']{1,1000})["']|<meta[^>]+content=["']([^"']{1,1000})["'][^>]*(?:property|name)=["']${name}["']`,
      'i',
    )
    const m = re.exec(html)
    const v = m?.[1] ?? m?.[2]
    if (v) return decode(v)
  }
  return null
}

function titleTag(html: string): string | null {
  const raw = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1]
  return raw ? decode(raw) : null
}

/** Título, descripción, sitio e imagen de un HTML (solo texto). */
export function parsePreview(
  html: string,
  pageUrl: string,
): Omit<LinkPreview, 'imageUrl'> & {
  image: string | null
} {
  const head = html.slice(0, HTML_MAX)
  const title = metaContent(head, ['og:title', 'twitter:title']) ?? titleTag(head)
  const description = metaContent(head, ['og:description', 'twitter:description', 'description'])
  const siteName =
    metaContent(head, ['og:site_name']) ?? new URL(pageUrl).hostname.replace(/^www\./, '')
  const rawImage = metaContent(head, ['og:image', 'og:image:url', 'twitter:image'])
  let image: string | null = null
  if (rawImage) {
    try {
      image = new URL(rawImage, pageUrl).toString()
    } catch {
      image = null
    }
  }
  return {
    url: pageUrl,
    title: title?.slice(0, 200) || null,
    description: description?.slice(0, 300) || null,
    siteName: siteName.slice(0, 80) || null,
    image,
  }
}

/** Obtiene la vista previa (null si el sitio no responde, no es HTML o no es seguro). */
export async function fetchLinkPreview(
  deps: Deps,
  tenantId: string,
  url: string,
): Promise<LinkPreview | null> {
  const policy = targetPolicyFromEnv(deps.env)
  const page = await safeFetch(url, {
    policy,
    maxBytes: HTML_MAX,
    timeoutMs: TIMEOUT,
    accept: 'text/html,application/xhtml+xml',
  })
  if (!page?.contentType.includes('html')) return null
  const meta = parsePreview(new TextDecoder().decode(page.body), page.url)
  if (!meta.title && !meta.description) return null
  let imageUrl: string | null = null
  if (meta.image && deps.storage.configured) {
    const img = await safeFetch(meta.image, {
      policy,
      maxBytes: IMAGE_MAX,
      timeoutMs: TIMEOUT,
      accept: 'image/*',
    })
    const mime = img && img.body.byteLength < IMAGE_MAX ? sniffImageMime(img.body) : null
    if (img && mime && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) {
      try {
        const clean = safeStoredImage(img.body, mime)
        const stored = await deps.storage.put(
          `${tenantId}/whatsapp/link-${randomUUID()}.${EXT_BY_MIME[mime] ?? 'jpg'}`,
          clean,
          mime,
        )
        imageUrl = stored.url
      } catch {
        imageUrl = null
      }
    }
  }
  return {
    url: meta.url,
    title: meta.title,
    description: meta.description,
    siteName: meta.siteName,
    imageUrl,
  }
}

/** `GET …/messages/:messageId/link-preview`: la calcula una vez y la guarda en el mensaje. */
export async function messageLinkPreview(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  messageId: string,
): Promise<Message> {
  const { msg } = await scope.db.read((tx) => loadMessage(tx, conversationId, messageId))
  const details = readDetails(msg.details)
  const link = msg.deletedAt ? null : firstLinkOf(msg.content)
  if (!link || details.linkPreviewTried) {
    return scope.db.read((tx) => decorateOne(tx, scope, msg))
  }
  const preview = await fetchLinkPreview(deps, msg.tenantId, link).catch(() => null)
  // La guarda el sistema del tenant (no el usuario): también solo lectura puede pedirla y no
  // cambia nada del cliente.
  const row = await deps.data.withTenant(botCtx(msg.tenantId), async (tx) => {
    const [updated] = await tx
      .update(messages)
      .set({ details: { ...details, linkPreview: preview, linkPreviewTried: true } })
      .where(eq(messages.id, messageId))
      .returning()
    return updated ?? msg
  })
  return scope.db.read((tx) => decorateOne(tx, scope, row))
}
