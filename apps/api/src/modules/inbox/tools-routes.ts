import {
  archiveInputSchema,
  attachmentsQuerySchema,
  avatarQuerySchema,
  blockedQuerySchema,
  blockInputSchema,
  conversationLabelsInputSchema,
  conversationSearchQuerySchema,
  idParamSchema,
  inboxLabelInputSchema,
  inboxLabelPatchSchema,
  inboxSettingsPatchSchema,
  newChatCheckSchema,
  newChatSchema,
  ok,
  pinInputSchema,
  quickReplyInputSchema,
  quickReplyPatchSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { listAttachments, searchConversation } from './attachments'
import { serveAvatar } from './avatar-file'
import { blockConversation, listBlocked, unblockById, unblockConversation } from './blocks'
import { deleteConversation, listDeleted, restoreConversation } from './delete-chat'
import * as labels from './labels'
import { startNewChat } from './new-chat'
import { checkNewChat, publicCheck } from './new-chat-check'
import { markUnread, setArchived, setPinned } from './personal'
import { contactProfile } from './profile'
import * as quick from './quick-replies'
import { getInboxSettings, updateInboxSettings } from './settings'

/*
 * Rutas nuevas de la bandeja (contratos `inbox-chat.ts` e `inbox-tools.ts`; permisos en
 * `route-policies.ts`). Se montan ANTES de `inboxRoutes` (sus rutas fijas ganan a `/:id`).
 *   /v1/inbox/new-chat[/check] · /blocked[/:id] · /deleted · /labels[/:id] · /quick-replies[/:id]
 *   /v1/inbox/settings · /:id/profile · /:id/avatar · /:id/attachments · /:id/search
 */
export function inboxToolsRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  const now = () => deps.integrations.clock.now()

  r.post('/new-chat/check', validate('json', newChatCheckSchema), async (c) =>
    c.json(ok(publicCheck(await checkNewChat(deps, scopeOf(c), c.req.valid('json'))))),
  )
  r.post('/new-chat', validate('json', newChatSchema), async (c) =>
    c.json(ok(await startNewChat(deps, scopeOf(c), c.req.valid('json'), now())), 201),
  )

  r.get('/blocked', validate('query', blockedQuerySchema), async (c) =>
    c.json(ok(await listBlocked(scopeOf(c), c.req.valid('query')))),
  )
  r.delete('/blocked/:id', id, async (c) =>
    c.json(ok(await unblockById(deps, scopeOf(c), c.req.valid('param').id))),
  )
  r.get('/deleted', async (c) => c.json(ok(await listDeleted(scopeOf(c)))))

  r.get('/labels', async (c) => c.json(ok(await labels.listLabels(scopeOf(c)))))
  r.post('/labels', validate('json', inboxLabelInputSchema), async (c) =>
    c.json(ok(await labels.createLabel(scopeOf(c), c.req.valid('json'))), 201),
  )
  r.patch('/labels/:id', id, validate('json', inboxLabelPatchSchema), async (c) =>
    c.json(ok(await labels.updateLabel(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )
  r.delete('/labels/:id', id, async (c) =>
    c.json(ok(await labels.deleteLabel(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/quick-replies', async (c) => c.json(ok(await quick.listQuickReplies(scopeOf(c)))))
  r.post('/quick-replies', validate('json', quickReplyInputSchema), async (c) =>
    c.json(ok(await quick.createQuickReply(scopeOf(c), c.req.valid('json'))), 201),
  )
  r.patch('/quick-replies/:id', id, validate('json', quickReplyPatchSchema), async (c) =>
    c.json(
      ok(await quick.updateQuickReply(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )
  r.delete('/quick-replies/:id', id, async (c) =>
    c.json(ok(await quick.deleteQuickReply(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/settings', async (c) => c.json(ok(await getInboxSettings(scopeOf(c)))))
  r.patch('/settings', validate('json', inboxSettingsPatchSchema), async (c) =>
    c.json(ok(await updateInboxSettings(scopeOf(c), c.req.valid('json')))),
  )

  r.get('/:id/profile', id, async (c) =>
    c.json(ok(await contactProfile(deps, scopeOf(c), c.req.valid('param').id))),
  )
  // foto de perfil guardada (binario; sin datos de contacto para el rol → 404).
  r.get('/:id/avatar', id, validate('query', avatarQuerySchema), async (c) =>
    serveAvatar(deps, c, scopeOf(c), c.req.valid('param').id, c.req.valid('query').size),
  )
  r.get('/:id/attachments', id, validate('query', attachmentsQuerySchema), async (c) =>
    c.json(ok(await listAttachments(scopeOf(c), c.req.valid('param').id, c.req.valid('query')))),
  )
  r.get('/:id/search', id, validate('query', conversationSearchQuerySchema), async (c) =>
    c.json(ok(await searchConversation(scopeOf(c), c.req.valid('param').id, c.req.valid('query')))),
  )
  return r
}

/** Acciones nuevas sobre un chat (`/v1/conversations/:id/...`). */
export function inboxChatRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  const now = () => deps.integrations.clock.now()

  r.post('/:id/pin', id, validate('json', pinInputSchema), async (c) =>
    c.json(ok(await setPinned(scopeOf(c), c.req.valid('param').id, c.req.valid('json'), now()))),
  )
  r.post('/:id/archive', id, validate('json', archiveInputSchema), async (c) =>
    c.json(ok(await setArchived(scopeOf(c), c.req.valid('param').id, c.req.valid('json'), now()))),
  )
  r.post('/:id/unread', id, async (c) =>
    c.json(ok(await markUnread(scopeOf(c), c.req.valid('param').id, now()))),
  )
  r.put('/:id/labels', id, validate('json', conversationLabelsInputSchema), async (c) =>
    c.json(
      ok(
        await labels.setConversationLabels(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          now(),
        ),
      ),
    ),
  )
  r.post('/:id/block', id, validate('json', blockInputSchema), async (c) =>
    c.json(
      ok(await blockConversation(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )
  r.delete('/:id/block', id, async (c) =>
    c.json(ok(await unblockConversation(deps, scopeOf(c), c.req.valid('param').id))),
  )
  r.delete('/:id', id, async (c) =>
    c.json(ok(await deleteConversation(scopeOf(c), c.req.valid('param').id, now()))),
  )
  r.post('/:id/restore', id, async (c) =>
    c.json(ok(await restoreConversation(scopeOf(c), c.req.valid('param').id, now()))),
  )
  return r
}
