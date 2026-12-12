import {
  assistantDraftNodePatchSchema,
  assistantDraftPutSchema,
  assistantNodeIdSchema,
  assistantPublishSchema,
  assistantRestoreSchema,
  assistantRevisionInputSchema,
  assistantSearchTestInputSchema,
  assistantTestChatInputSchema,
  assistantTestChatResetSchema,
  assistantUsageQuerySchema,
  assistantVersionQuerySchema,
  assistantVersionsQuerySchema,
  ok,
  uuidSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { usageByMonth } from '../ai-usage/service'
import { aiQuota, type GuardDeps } from '../billing/guard'
import { menusRoutes } from '../messaging/menus/routes'
import { voiceRoutes } from '../voice/routes'
import * as service from './service'
import { resetTestChat, searchTest, testChat } from './test-api'
import type { TestChatDeps } from './test-chat'
import * as versions from './versions'

/**
 * `/v1/assistant` — asistente configurable. Todas las rutas piden `assistant:configure`
 * (solo admin; asesor, solo lectura y API keys → 404 genérico, como si no existieran) y la RLS
 * de las tablas repite la regla. Contratos: packages/contracts/src/assistant/{routes,test-chat,
 * usage}.ts.
 */
export function assistantRoutes(deps: TestChatDeps & GuardDeps & Pick<AppDeps, 'rateLimiter'>) {
  const r = new Hono<AppEnv>()
  const idParam = validate('param', z.object({ id: uuidSchema }))

  r.get('/', async (c) => c.json(ok(await service.getState(scopeOf(c)))))

  r.put('/draft', validate('json', assistantDraftPutSchema), async (c) =>
    c.json(ok(await service.putDraft(scopeOf(c), c.req.valid('json')))),
  )

  r.patch(
    '/draft/nodes/:node',
    validate('param', z.object({ node: assistantNodeIdSchema })),
    validate('json', assistantDraftNodePatchSchema),
    async (c) =>
      c.json(
        ok(
          await service.patchDraftNode(scopeOf(c), c.req.valid('param').node, c.req.valid('json')),
        ),
      ),
  )

  r.post('/draft/discard', validate('json', assistantRevisionInputSchema), async (c) =>
    c.json(ok(await service.discardDraft(scopeOf(c), c.req.valid('json')))),
  )

  r.post('/publish', validate('json', assistantPublishSchema), async (c) =>
    c.json(ok(await versions.publish(scopeOf(c), c.req.valid('json')))),
  )

  r.get('/versions', validate('query', assistantVersionsQuerySchema), async (c) =>
    c.json(ok(await versions.listVersions(scopeOf(c), c.req.valid('query')))),
  )

  r.get('/versions/:id', idParam, validate('query', assistantVersionQuerySchema), async (c) =>
    c.json(
      ok(
        await versions.getVersion(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('query').against,
        ),
      ),
    ),
  )

  r.post('/versions/:id/restore', idParam, validate('json', assistantRestoreSchema), async (c) =>
    c.json(ok(await versions.restore(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )

  // Probar con el borrador, la publicada o una versión (misma construcción del turno que
  // producción, en modo prueba: nada se envía ni queda guardado; test-chat.ts). Mismo límite que
  // el chat del monitor: 20 mensajes por minuto y usuario, y la cuota diaria de IA del panel.
  r.post(
    '/test-chat',
    deps.rateLimiter.middleware('assistant-test-chat', 20, (c) => c.var.auth.userId, 60),
    validate('json', assistantTestChatInputSchema),
    aiQuota(deps),
    async (c) => c.json(ok(await testChat(deps, scopeOf(c), c.req.valid('json')))),
  )
  r.post('/test-chat/reset', validate('json', assistantTestChatResetSchema), async (c) =>
    c.json(ok(resetTestChat(scopeOf(c)))),
  )
  r.post(
    '/knowledge/search-test',
    deps.rateLimiter.middleware('assistant-search-test', 30, (c) => c.var.auth.userId, 60),
    validate('json', assistantSearchTestInputSchema),
    async (c) => c.json(ok(await searchTest(deps, scopeOf(c), c.req.valid('json')))),
  )

  // consumo de la IA por mes (turnos, tokens, contingencias) de esta inmobiliaria.
  r.get('/usage', validate('query', assistantUsageQuerySchema), async (c) =>
    c.json(ok(await usageByMonth(scopeOf(c), c.req.valid('query'), deps.integrations.clock.now()))),
  )

  // voz del Empleado IA (ajustes y catálogo de voces de ElevenLabs).
  r.route('/voice', voiceRoutes(deps))
  // mensajes con opciones (menús que se pulsan / menú numerado por QR).
  r.route('/menus', menusRoutes())

  return r
}
