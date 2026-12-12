import type { AppDeps } from '../../context'
import { UpstreamError } from '../../integrations/http'

/*
 * Plazo de un turno del asistente (ASISTENTE-CONFIGURABLE.md §10): la API corta `/agent/run` a
 * los `AI_AGENT_TIMEOUT_MS` (50 s; la IA corta su turno a los 40 s) y el `turn_token` lleva ese
 * mismo plazo para que la pasarela rechace las escrituras tardías (409 `TURN_EXPIRED`).
 *
 * Excepción SOLO de desarrollo: con el proveedor puente (`AI_PROVIDER=bridge`, un agente responde
 * a mano y la IA no tiene plazo) la API espera `AI_BRIDGE_AGENT_TIMEOUT_MS`. Se detecta con
 * `/health` (`provider: "bridge"`, caché de 1 min) y nunca en producción: el puente no arranca
 * fuera de `ENV=development|test`, y la API ni siquiera pregunta con `NODE_ENV=production`.
 */

const HEALTH_TTL_MS = 60_000
let bridgeCache: { value: boolean; at: number } | null = null

/** Solo pruebas. */
export function resetAgentTimeoutCache(): void {
  bridgeCache = null
}

async function usesBridge(deps: Pick<AppDeps, 'env' | 'integrations'>): Promise<boolean> {
  if (deps.env.NODE_ENV === 'production' || !deps.integrations.ai.configured) return false
  const now = Date.now()
  if (bridgeCache && now - bridgeCache.at < HEALTH_TTL_MS) return bridgeCache.value
  let value = false
  try {
    const health = (await deps.integrations.ai.health()) as { provider?: unknown }
    value = health.provider === 'bridge'
  } catch {
    value = false
  }
  bridgeCache = { value, at: now }
  return value
}

/** Milisegundos que la API espera a la IA en este turno. */
export async function agentTimeoutMs(deps: Pick<AppDeps, 'env' | 'integrations'>): Promise<number> {
  return (await usesBridge(deps))
    ? deps.env.AI_BRIDGE_AGENT_TIMEOUT_MS
    : deps.env.AI_AGENT_TIMEOUT_MS
}

/** Error de plazo vencido (la API dejó de esperar a la IA). */
export class AgentTimeoutError extends UpstreamError {
  constructor(ms: number) {
    super('Servicio de IA', 504, `Servicio de IA: sin respuesta en ${Math.round(ms / 1000)} s`)
  }
}

/**
 * Corre `fn` con el plazo: si no termina a tiempo, rechaza con `AgentTimeoutError` (el cliente
 * HTTP además aborta la petición con el mismo plazo). Lo que la IA intente escribir después lo
 * frena la pasarela con el `deadline` del turno.
 */
export async function withAgentDeadline<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AgentTimeoutError(ms)), ms)
  })
  try {
    return await Promise.race([fn(), expired])
  } finally {
    clearTimeout(timer)
  }
}
