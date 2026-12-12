import { type AssistantMenusConfig, assistantMenusStateSchema } from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * «Mensajes con opciones» del Empleado IA: `GET/PUT /v1/assistant/menus` (solo
 * `assistant:configure`). Se guardan y aplican de inmediato (no van al borrador del flujo).
 */

export const assistantMenusQuery = queryOptions({
  queryKey: queryKeys.assistantConfig.menus(),
  queryFn: ({ signal }) =>
    api.get('/v1/assistant/menus', { schema: assistantMenusStateSchema, signal }),
})

export const saveMenusConfig = (config: AssistantMenusConfig) =>
  api.put('/v1/assistant/menus', config, { schema: assistantMenusStateSchema })
