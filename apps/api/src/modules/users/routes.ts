import {
  AVATAR_MAX_BYTES,
  IMAGE_SOURCE_MAX_BYTES,
  idParamSchema,
  legalAcceptanceSchema,
  ok,
  profileUpdateSchema,
  userInviteSchema,
  userListQuerySchema,
  userUpdateSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { readEditableImageForm } from '../../lib/editable-image'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { planGuard } from '../billing/guard'
import { acceptLegal } from './legal-acceptance'
import * as service from './service'

/** `/v1/users` — equipo del tenant. Gestión: admin (`team:manage`). */
export function usersRoutes(
  deps: Pick<AppDeps, 'dbs' | 'data' | 'auth' | 'email' | 'env' | 'storage'>,
) {
  const r = new Hono<AppEnv>()

  r.get('/', validate('query', userListQuerySchema), async (c) =>
    c.json(ok(await service.listUsers(deps, scopeOf(c), c.req.valid('query')))),
  )

  r.patch('/me', validate('json', profileUpdateSchema), async (c) =>
    c.json(ok(await service.updateProfile(deps, scopeOf(c), c.req.valid('json')))),
  )

  r.post(
    '/me/avatar',
    bodyLimit(AVATAR_MAX_BYTES + IMAGE_SOURCE_MAX_BYTES + 512 * 1024),
    async (c) => {
      const input = readEditableImageForm(await c.req.parseBody(), 'la imagen')
      return c.json(ok(await service.uploadAvatar(deps, scopeOf(c), input)))
    },
  )

  r.delete('/me/avatar', async (c) => c.json(ok(await service.deleteAvatar(deps, scopeOf(c)))))

  // aceptación de términos y datos de la PROPIA cuenta (todo rol con sesión).
  r.post('/me/legal-acceptance', validate('json', legalAcceptanceSchema), async (c) => {
    const userAgent = c.req.header('user-agent') ?? null
    return c.json(ok(await acceptLegal(deps, scopeOf(c), c.req.valid('json'), userAgent)))
  })

  r.post('/invite', validate('json', userInviteSchema), planGuard(deps, 'users'), async (c) =>
    c.json(ok(await service.inviteUser(deps, scopeOf(c), c.req.valid('json'))), 201),
  )

  r.get('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.getUser(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/:id', validate('param', idParamSchema), validate('json', userUpdateSchema), async (c) =>
    c.json(
      ok(await service.updateUser(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/resend-invite', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.resendInvite(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/deactivate', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.setActive(deps, scopeOf(c), c.req.valid('param').id, false))),
  )

  r.post('/:id/activate', validate('param', idParamSchema), planGuard(deps, 'users'), async (c) =>
    c.json(ok(await service.setActive(deps, scopeOf(c), c.req.valid('param').id, true))),
  )

  r.delete('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.deleteUser(deps, scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
