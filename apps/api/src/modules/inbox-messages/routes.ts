import {
  deleteMessageQuerySchema,
  editMessageSchema,
  forwardInputSchema,
  idParamSchema,
  ok,
  reactionInputSchema,
  starInputSchema,
  starredQuerySchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { errors } from '../../lib/errors'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { editMessage, react, starMessage } from './actions'
import { sendAttachmentMessage } from './attachments'
import { forwardMessage } from './forward'
import { messageLinkPreview } from './link-preview'
import { sendTyping } from './presence'
import { deleteMessage, messageRevisionsOf, restoreMessage } from './remove'
import { retryMessage } from './retry'
import { inboxSettingsView, listStarred } from './starred'

/*
 * mensajes ricos de la Bandeja (contrato `contracts/src/inbox-messages.ts`; permisos en
 * `route-policies.ts`). Se montan en `/v1/conversations` y `/v1/inbox` junto a las rutas de
 * ; los permisos los aplica `authorizeRoute` ANTES (lo ajeno es 404 genérico por RLS).
 */

const msgParams = validate('param', z.object({ id: z.uuid(), messageId: z.uuid() }))
/** Tope del cuerpo multipart (el límite fino por canal y por inmobiliaria va en el servicio). */
const ATTACHMENT_BODY_MAX = 101 * 1024 * 1024

export function inboxMessageRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()

  r.post(
    '/:id/attachments',
    validate('param', idParamSchema),
    bodyLimit(ATTACHMENT_BODY_MAX),
    async (c) => {
      const form = await c.req.parseBody()
      const file = form.file
      if (!(file instanceof File)) throw errors.validation('Adjunta un archivo')
      const text = (v: unknown) => (typeof v === 'string' ? v : null)
      const replyToId = text(form.replyToId)
      if (replyToId && !z.uuid().safeParse(replyToId).success) {
        throw errors.validation('Mensaje citado inválido')
      }
      const duration = Number(text(form.durationMs) ?? '')
      const msg = await sendAttachmentMessage(deps, scopeOf(c), c.req.valid('param').id, {
        file,
        caption: text(form.caption),
        voice: text(form.voice) === 'true',
        replyToId,
        durationMs: Number.isFinite(duration) ? duration : null,
      })
      return c.json(ok(msg), 201)
    },
  )

  r.patch('/:id/messages/:messageId', msgParams, validate('json', editMessageSchema), async (c) => {
    const { id, messageId } = c.req.valid('param')
    return c.json(
      ok(await editMessage(deps, scopeOf(c), id, messageId, c.req.valid('json').content)),
    )
  })

  r.delete(
    '/:id/messages/:messageId',
    msgParams,
    validate('query', deleteMessageQuerySchema),
    async (c) => {
      const { id, messageId } = c.req.valid('param')
      return c.json(
        ok(await deleteMessage(deps, scopeOf(c), id, messageId, c.req.valid('query').for)),
      )
    },
  )

  r.post('/:id/messages/:messageId/restore', msgParams, async (c) => {
    const { id, messageId } = c.req.valid('param')
    return c.json(ok(await restoreMessage(scopeOf(c), id, messageId)))
  })

  r.get('/:id/messages/:messageId/revisions', msgParams, async (c) => {
    const { id, messageId } = c.req.valid('param')
    return c.json(ok(await messageRevisionsOf(scopeOf(c), id, messageId)))
  })

  r.put(
    '/:id/messages/:messageId/reaction',
    msgParams,
    validate('json', reactionInputSchema),
    async (c) => {
      const { id, messageId } = c.req.valid('param')
      return c.json(ok(await react(deps, scopeOf(c), id, messageId, c.req.valid('json').emoji)))
    },
  )

  r.put(
    '/:id/messages/:messageId/star',
    msgParams,
    validate('json', starInputSchema),
    async (c) => {
      const { id, messageId } = c.req.valid('param')
      return c.json(ok(await starMessage(scopeOf(c), id, messageId, c.req.valid('json').starred)))
    },
  )

  r.post(
    '/:id/messages/:messageId/forward',
    msgParams,
    validate('json', forwardInputSchema),
    async (c) => {
      const { id, messageId } = c.req.valid('param')
      const out = await forwardMessage(
        deps,
        scopeOf(c),
        id,
        messageId,
        c.req.valid('json').conversationIds,
      )
      return c.json(ok(out), 201)
    },
  )

  // reintentar un mensaje no entregado y «escribiendo…» hacia el cliente.
  r.post('/:id/messages/:messageId/retry', msgParams, async (c) => {
    const { id, messageId } = c.req.valid('param')
    return c.json(ok(await retryMessage(deps, scopeOf(c), id, messageId)))
  })

  r.post('/:id/typing', validate('param', idParamSchema), async (c) =>
    c.json(ok(await sendTyping(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/messages/:messageId/link-preview', msgParams, async (c) => {
    const { id, messageId } = c.req.valid('param')
    return c.json(ok(await messageLinkPreview(deps, scopeOf(c), id, messageId)))
  })

  return r
}

/** `/v1/inbox/media-settings` y `/v1/inbox/starred` (se montan ANTES de `/v1/inbox/:id`). */
export function inboxExtraRoutes() {
  const r = new Hono<AppEnv>()
  r.get('/media-settings', async (c) => c.json(ok(await inboxSettingsView(scopeOf(c)))))
  r.get('/starred', validate('query', starredQuerySchema), async (c) =>
    c.json(ok(await listStarred(scopeOf(c), c.req.valid('query')))),
  )
  return r
}
