import {
  type CopilotConfig,
  copilotMemberSchema,
  copilotPairingCodeSchema,
  copilotSwitchSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'

/*
 * Interruptores del copiloto con efecto inmediato (general y por persona), código de
 * vinculación y «Desconectar WhatsApp». Los interruptores son OPTIMISTAS: cambian al instante y,
 * si la API falla, vuelven atrás con un mensaje claro.
 */

const BASE = '/v1/tenant/copilot'
const CONFIG = ['copilot', 'config'] as const
const SWITCH = ['copilot', 'switch'] as const

export const copilotSwitchQuery = () =>
  queryOptions({
    queryKey: SWITCH,
    queryFn: ({ signal }) => api.get(`${BASE}/settings`, { schema: copilotSwitchSchema, signal }),
    staleTime: 10_000,
  })

/** Interruptor general de la inmobiliaria. */
export function useSetCopilotSwitch() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (enabled: boolean) =>
      api.put(`${BASE}/settings`, { enabled }, { schema: copilotSwitchSchema }),
    onMutate: async (enabled) => {
      await qc.cancelQueries({ queryKey: SWITCH })
      const before = qc.getQueryData<{ enabled: boolean }>(SWITCH)
      qc.setQueryData(SWITCH, { enabled })
      return { before }
    },
    onError: (_err, enabled, ctx) => {
      qc.setQueryData(SWITCH, ctx?.before)
      toast.error(
        `No se pudo ${enabled ? 'encender' : 'apagar'} el copiloto. Revisa tu conexión e inténtalo de nuevo.`,
      )
    },
    onSuccess: (_d, enabled) =>
      toast.success(
        enabled
          ? 'Copiloto encendido'
          : 'Copiloto apagado: no responde a nadie y se cancelaron los cambios pendientes',
      ),
  })
}

/** Interruptor de una persona (autorizada = encendida; excluida = apagada). */
export function useSetMemberOn() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: ({ id, on }: { id: string; on: boolean; name: string }) =>
      api.patch(
        `${BASE}/members/${id}`,
        { status: on ? 'authorized' : 'excluded' },
        { schema: copilotMemberSchema },
      ),
    onMutate: async ({ id, on }) => {
      await qc.cancelQueries({ queryKey: CONFIG })
      const before = qc.getQueryData<CopilotConfig>(CONFIG)
      if (before) {
        qc.setQueryData<CopilotConfig>(CONFIG, {
          ...before,
          members: before.members.map((m) =>
            m.id === id ? { ...m, status: on ? 'authorized' : 'excluded' } : m,
          ),
        })
      }
      return { before }
    },
    onError: (_err, { on, name }, ctx) => {
      if (ctx?.before) qc.setQueryData(CONFIG, ctx.before)
      toast.error(
        `No se pudo ${on ? 'encender' : 'apagar'} el copiloto para ${name}. Inténtalo de nuevo.`,
      )
    },
    onSuccess: (_d, { on, name }) =>
      toast.success(on ? `Copiloto encendido para ${name}` : `Copiloto apagado para ${name}`),
    onSettled: () => qc.invalidateQueries({ queryKey: CONFIG }),
  })
}

/** Código de un solo uso para conectar el WhatsApp de una persona (solo viaja esta vez). */
export function usePairingCode() {
  return useMutation({
    meta: { silentError: true },
    mutationFn: (id: string) =>
      api.post(`${BASE}/members/${id}/pairing-code`, undefined, {
        schema: copilotPairingCodeSchema,
      }),
  })
}

export function useDisconnectMember() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true, successMessage: 'WhatsApp desconectado: necesita un código nuevo' },
    mutationFn: (id: string) =>
      api.post(`${BASE}/members/${id}/disconnect`, undefined, { schema: copilotMemberSchema }),
    onSuccess: () => qc.invalidateQueries({ queryKey: CONFIG }),
    onError: (err) => toast.error(err.message),
  })
}
