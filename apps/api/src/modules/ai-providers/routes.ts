import {
  aiFxRateInputSchema,
  aiImageRoutingInputSchema,
  aiModelPriceInputSchema,
  aiModelsQuerySchema,
  aiProviderKeyInputSchema,
  aiProviderParamSchema,
  aiProviderUpdateSchema,
  aiRoutingInputSchema,
  aiSpendQuerySchema,
  ok,
} from '@inmobiliaria/contracts'
import type { Context, Hono } from 'hono'
import type { AppEnv } from '../../context'
import { validate } from '../../middleware/validate'
import type { PlatformScope } from '../platform/service/common'
import { checkProvider } from './check'
import { getImageRouting, setImageRouting } from './image-models'
import * as service from './service'
import { spend } from './spend'

/**
 * `/platform/ai/*`: proveedores de IA de la plataforma. Se registran DENTRO de
 * `platformRoutes` (superadministrador + 2FA + Origin, y el permiso de cada ruta en
 * `PLATFORM_ROUTE_POLICIES`): para cualquier otro actor son el 404 genérico de una ruta que no
 * existe. Las respuestas nunca traen una clave (solo «sí/no» y sus últimos 4 caracteres).
 */
export function registerAiProviderRoutes(
  r: Hono<AppEnv>,
  deps: service.Deps,
  scopeOf: (c: Context<AppEnv>) => PlatformScope,
) {
  r.get('/ai/providers', async (c) => c.json(ok(await service.listProviderStatus(deps))))
  r.put(
    '/ai/providers/:provider/key',
    validate('param', aiProviderParamSchema),
    validate('json', aiProviderKeyInputSchema),
    async (c) =>
      c.json(
        ok(
          await service.setProviderKey(
            deps,
            scopeOf(c),
            c.req.valid('param').provider,
            c.req.valid('json').apiKey,
          ),
        ),
      ),
  )
  r.delete('/ai/providers/:provider/key', validate('param', aiProviderParamSchema), async (c) =>
    c.json(ok(await service.removeProviderKey(deps, scopeOf(c), c.req.valid('param').provider))),
  )
  r.patch(
    '/ai/providers/:provider',
    validate('param', aiProviderParamSchema),
    validate('json', aiProviderUpdateSchema),
    async (c) =>
      c.json(
        ok(
          await service.updateProviderSettings(
            deps,
            scopeOf(c),
            c.req.valid('param').provider,
            c.req.valid('json'),
          ),
        ),
      ),
  )
  r.get(
    '/ai/providers/:provider/models',
    validate('param', aiProviderParamSchema),
    validate('query', aiModelsQuerySchema),
    async (c) =>
      c.json(
        ok(
          await service.providerModels(
            deps,
            c.req.valid('param').provider,
            c.req.valid('query').refresh === true,
          ),
        ),
      ),
  )
  r.get('/ai/providers/:provider/balance', validate('param', aiProviderParamSchema), async (c) =>
    c.json(ok(await service.providerBalance(deps, c.req.valid('param').provider))),
  )
  r.post('/ai/providers/:provider/check', validate('param', aiProviderParamSchema), async (c) =>
    c.json(ok(await checkProvider(deps, c.req.valid('param').provider))),
  )
  r.get('/ai/routing', async (c) => c.json(ok(await service.getRouting(deps))))
  r.put('/ai/routing', validate('json', aiRoutingInputSchema), async (c) =>
    c.json(ok(await service.setRouting(deps, scopeOf(c), c.req.valid('json')))),
  )
  // cadena de modelos de IMAGEN del copiloto (verificada con una llamada real mínima).
  r.get('/ai/image-routing', async (c) => c.json(ok(await getImageRouting(deps))))
  r.put('/ai/image-routing', validate('json', aiImageRoutingInputSchema), async (c) =>
    c.json(ok(await setImageRouting(deps, scopeOf(c), c.req.valid('json')))),
  )
  r.get('/ai/prices', async (c) => c.json(ok(await service.listPrices(deps))))
  r.put('/ai/prices', validate('json', aiModelPriceInputSchema), async (c) =>
    c.json(ok(await service.setPrice(deps, scopeOf(c), c.req.valid('json')))),
  )
  r.get('/ai/fx-rate', async (c) => c.json(ok(await service.getFxRate(deps))))
  r.put('/ai/fx-rate', validate('json', aiFxRateInputSchema), async (c) =>
    c.json(ok(await service.setFxRate(deps, scopeOf(c), c.req.valid('json')))),
  )
  r.get('/ai/spend', validate('query', aiSpendQuerySchema), async (c) =>
    c.json(ok(await spend(deps, c.req.valid('query')))),
  )
}
