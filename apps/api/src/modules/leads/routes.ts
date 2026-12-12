import {
  avatarQuerySchema,
  botPauseSchema,
  conversationUpdateSchema,
  idParamSchema,
  leadBoardQuerySchema,
  leadCloseSuggestionActionSchema,
  leadCreateSchema,
  leadListExportQuerySchema,
  leadListQuerySchema,
  leadMergeInputSchema,
  leadMergePreviewInputSchema,
  leadNoteInputSchema,
  leadNoteParamSchema,
  leadPropertyViewInputSchema,
  leadStatusMoveSchema,
  leadUpdateSchema,
  messageListQuerySchema,
  ok,
  uuidSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { costlyLimit } from '../../middleware/costly-limit'
import { validate } from '../../middleware/validate'
import { type GuardDeps, planGuard, planLimitsEnabled } from '../billing/guard'
import { serveLeadAvatar } from './avatar'
import { exportLeadsCsv } from './export-csv'
import { listMerges, mergeLeads, previewMerge } from './merge'
import { addNote, deleteNote, listNotes } from './notes'
import { confirmCloseSuggestion, dismissCloseSuggestion, verifyLead } from './review'
import * as service from './service'

/**
 * `/v1/leads` — leads, kanban, pausa del bot, vistas de propiedades y conversaciones.
 * Lectura: cualquier rol. Escritura: `leads:write` (admin/agent). Borrar: admin (RLS igual).
 */
export function leadsRoutes(deps: GuardDeps & Pick<AppDeps, 'storage' | 'rateLimiter'>) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/', validate('query', leadListQuerySchema), async (c) =>
    c.json(ok(await service.listLeads(scopeOf(c), c.req.valid('query')))),
  )

  // Literal antes de `/:id`.
  r.get('/board', validate('query', leadBoardQuerySchema), async (c) =>
    c.json(ok(await service.getBoard(scopeOf(c), c.req.valid('query')))),
  )

  // CSV del listado con los filtros activos (literal antes de `/:id`).
  r.get(
    '/export',
    costlyLimit(deps, 'leadListExport'),
    validate('query', leadListExportQuerySchema),
    async (c) => {
      const out = await exportLeadsCsv(scopeOf(c), c.req.valid('query'))
      return new Response(out.csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Export-Count': String(out.count),
          'X-Export-Total': String(out.total),
        },
      })
    },
  )

  r.post('/', validate('json', leadCreateSchema), planGuard(deps, 'leadsPerMonth'), async (c) =>
    c.json(
      ok(
        await service.createLead(scopeOf(c), c.req.valid('json'), {
          planLimits: planLimitsEnabled(deps.env),
        }),
      ),
      201,
    ),
  )

  r.get('/:id', id, async (c) =>
    c.json(ok(await service.getLead(scopeOf(c), c.req.valid('param').id))),
  )

  // foto de perfil guardada del contacto (solo lectura y API keys → 404).
  r.get('/:id/avatar', id, validate('query', avatarQuerySchema), async (c) =>
    serveLeadAvatar(deps, c, scopeOf(c), c.req.valid('param').id, c.req.valid('query').size),
  )

  r.patch('/:id', id, validate('json', leadUpdateSchema), async (c) =>
    c.json(ok(await service.updateLead(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )

  r.patch('/:id/status', id, validate('json', leadStatusMoveSchema), async (c) =>
    c.json(
      ok(
        await service.moveLeadStatus(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json').status,
        ),
      ),
    ),
  )

  r.delete('/:id', id, async (c) =>
    c.json(ok(await service.deleteLead(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/bot/pause', id, validate('json', botPauseSchema), async (c) =>
    c.json(
      ok(await service.pauseLeadBot(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/bot/resume', id, async (c) =>
    c.json(ok(await service.resumeLeadBot(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/conversations', id, async (c) =>
    c.json(ok(await service.listLeadConversations(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/property-views', id, async (c) =>
    c.json(ok(await service.listPropertyViews(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/property-views', id, validate('json', leadPropertyViewInputSchema), async (c) =>
    c.json(
      ok(
        await service.upsertPropertyView(scopeOf(c), c.req.valid('param').id, c.req.valid('json')),
      ),
      201,
    ),
  )

  // Fusión manual de un cliente que escribió por varios canales (solo admin).
  r.post('/:id/merge/preview', id, validate('json', leadMergePreviewInputSchema), async (c) =>
    c.json(
      ok(await previewMerge(scopeOf(c), c.req.valid('param').id, c.req.valid('json').sourceLeadId)),
    ),
  )

  r.post('/:id/merge', id, validate('json', leadMergeInputSchema), async (c) =>
    c.json(
      ok(await mergeLeads(scopeOf(c), c.req.valid('param').id, c.req.valid('json').sourceLeadId)),
    ),
  )

  r.get('/:id/merges', id, async (c) =>
    c.json(ok({ items: await listMerges(scopeOf(c), c.req.valid('param').id) })),
  )

  // notas del equipo con autor y fecha (borrar: su autor o un administrador).
  r.get('/:id/notes', id, async (c) =>
    c.json(ok({ items: await listNotes(scopeOf(c), c.req.valid('param').id) })),
  )

  r.post('/:id/notes', id, validate('json', leadNoteInputSchema), async (c) =>
    c.json(ok(await addNote(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))), 201),
  )

  r.delete('/:id/notes/:noteId', validate('param', leadNoteParamSchema), async (c) => {
    const p = c.req.valid('param')
    return c.json(ok(await deleteNote(scopeOf(c), p.id, p.noteId)))
  })

  // validar a mano un cliente del portal y resolver cierres sugeridos por el asistente.
  r.post('/:id/verify', id, async (c) =>
    c.json(ok(await verifyLead(scopeOf(c), c.req.valid('param').id))),
  )

  const action = validate('json', leadCloseSuggestionActionSchema)
  r.post('/:id/close-suggestion/confirm', id, action, async (c) =>
    c.json(
      ok(
        await confirmCloseSuggestion(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json').suggestionId,
        ),
      ),
    ),
  )

  r.post('/:id/close-suggestion/dismiss', id, action, async (c) =>
    c.json(
      ok(
        await dismissCloseSuggestion(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json').suggestionId,
        ),
      ),
    ),
  )

  r.delete(
    '/:id/property-views/:propertyId',
    validate('param', z.object({ id: uuidSchema, propertyId: uuidSchema })),
    async (c) => {
      const p = c.req.valid('param')
      return c.json(ok(await service.deletePropertyView(scopeOf(c), p.id, p.propertyId)))
    },
  )

  return r
}

/**
 * `/v1/conversations` — detalle, estado, pausa del bot por conversación y mensajes (cursor).
 * El envío manual de mensajes (`POST /:id/messages`) depende del canal de WhatsApp (F4b).
 */
export function conversationsRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/:id', id, async (c) =>
    c.json(ok(await service.getConversation(scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/:id', id, validate('json', conversationUpdateSchema), async (c) =>
    c.json(
      ok(
        await service.updateConversation(scopeOf(c), c.req.valid('param').id, c.req.valid('json')),
      ),
    ),
  )

  r.post('/:id/bot/pause', id, validate('json', botPauseSchema), async (c) =>
    c.json(
      ok(
        await service.pauseConversationBot(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
    ),
  )

  r.post('/:id/bot/resume', id, async (c) =>
    c.json(ok(await service.resumeConversationBot(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/messages', id, validate('query', messageListQuerySchema), async (c) =>
    c.json(
      ok(await service.listMessages(scopeOf(c), c.req.valid('param').id, c.req.valid('query'))),
    ),
  )

  return r
}
