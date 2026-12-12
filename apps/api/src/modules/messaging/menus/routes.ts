import { assistantMenusConfigSchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../../context'
import { scopeOf } from '../../../lib/scope'
import { validate } from '../../../middleware/validate'
import { getMenusState, putMenusConfig } from './config'

/**
 * `/v1/assistant/menus` (`assistant:configure`, solo admin; el resto recibe el 404 genérico):
 * «Mensajes con opciones» del Empleado IA. PUT valida los límites de Meta (`contracts/menus`):
 * lo que no cabe en un botón o una fila es 400 con el campo exacto.
 */
export function menusRoutes() {
  const r = new Hono<AppEnv>()
  r.get('/', async (c) => c.json(ok(await getMenusState(scopeOf(c)))))
  r.put('/', validate('json', assistantMenusConfigSchema), async (c) =>
    c.json(ok(await putMenusConfig(scopeOf(c), c.req.valid('json')))),
  )
  return r
}
