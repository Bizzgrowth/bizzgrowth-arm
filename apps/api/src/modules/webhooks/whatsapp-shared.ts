import { timingSafeEqual } from 'node:crypto'
import { fail } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { whatsappChannels } from '../../db/schema'
import { JOB_NAMES } from '../../integrations/runtime'
import { parseMetaWebhook, verifyMetaSignature } from '../../integrations/whatsapp'
import { applyMessageUpdates } from '../inbox-messages/updates'
import { serializeInbound } from '../messaging/pipeline'
import {
  applyMetaStatusChanges,
  metaPhoneNumberIds,
  routeDeliversMessages,
} from '../whatsapp/numbers/webhook'

/*
 * `/webhooks/whatsapp/meta` — URL COMPARTIDA de WhatsApp Cloud API para la app de la plataforma
 * (respaldo si Meta no acepta la URL propia por WABA, CANALES-Y-BANDEJA.md §4.2 paso 4).
 *  - GET: verificación con META_WEBHOOK_VERIFY_TOKEN.
 *  - POST: firma `X-Hub-Signature-256` con META_APP_SECRET; cada cambio se enruta por su
 *    `metadata.phone_number_id` a la vía de Meta que lo tiene (SEC-13: cada vía solo recibe los
 *    cambios de SU número). Números desconocidos se ignoran (200, Meta no reintenta).
 */

function constantEq(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function mountSharedWhatsappMeta(r: Hono<AppEnv>, deps: AppDeps) {
  r.get('/whatsapp/meta', (c) => {
    const expected = deps.env.META_WEBHOOK_VERIFY_TOKEN
    const token = c.req.query('hub.verify_token') ?? ''
    if (!expected || c.req.query('hub.mode') !== 'subscribe' || !constantEq(token, expected)) {
      return c.json(fail('FORBIDDEN', 'Token de verificación inválido'), 403)
    }
    return c.text(c.req.query('hub.challenge') ?? '', 200)
  })

  r.post('/whatsapp/meta', async (c) => {
    const raw = await c.req.text()
    const secret = deps.env.META_APP_SECRET
    if (
      !deps.env.META_WEBHOOK_VERIFY_TOKEN ||
      !secret ||
      !verifyMetaSignature(raw, c.req.header('x-hub-signature-256'), secret)
    ) {
      return c.json(fail('UNAUTHORIZED', 'Firma o token del webhook inválido'), 401)
    }
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return c.json(fail('BAD_REQUEST', 'JSON inválido'), 400)
    }
    let received = 0
    for (const phoneNumberId of metaPhoneNumberIds(body)) {
      const [row] = await deps.data.withSystem((tx) =>
        tx
          .select()
          .from(whatsappChannels)
          .where(
            and(
              eq(whatsappChannels.provider, 'meta'),
              eq(whatsappChannels.externalId, phoneNumberId),
            ),
          ),
      )
      if (!row) continue
      await applyMetaStatusChanges(deps, row, body)
      if (!routeDeliversMessages(row)) continue
      const parsed = parseMetaWebhook(body, { phoneNumberId })
      // entrega/lectura y reacciones (sin pasar por la IA).
      if (parsed.updates?.length) await applyMessageUpdates(deps, row.tenantId, parsed.updates)
      for (const m of parsed.messages) {
        const job = serializeInbound({ ...m, tenantId: row.tenantId, channelId: row.id })
        await deps.integrations.queue.send(JOB_NAMES.inbound, { ...job })
        received++
      }
    }
    return c.json({ success: true, data: { received } })
  })
}
