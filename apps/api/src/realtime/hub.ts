import { randomUUID } from 'node:crypto'
import {
  type RealtimeEvent,
  type RealtimeEventData,
  type RealtimeEventType,
  tenantChannel,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type postgres from 'postgres'
import type { Tx } from '../db/client'
import type { Logger } from '../lib/logger'

/**
 * Tiempo real con PostgreSQL LISTEN/NOTIFY (sin Redis).
 *  - Emisión: `publishEvent(tx, tenantId, type, data)` dentro de la MISMA transacción del
 *    cambio → NOTIFY se entrega solo si la transacción confirma (nunca eventos "fantasma").
 *  - Recepción: el hub abre UNA conexión LISTEN (la de postgres.js) y se suscribe al canal
 *    del tenant (`tenant_<uuid>`) mientras haya al menos un cliente SSE de ese tenant.
 *  - Aislamiento: cada canal es de un solo tenant; además se descarta todo evento cuyo
 *    `tenantId` no coincida con el canal.
 * Con varias réplicas de la API cada una escucha por su cuenta (NOTIFY llega a todas).
 */
export type Listener = (event: RealtimeEvent) => void

export interface RealtimeHub {
  subscribe(tenantId: string, listener: Listener): Promise<() => Promise<void>>
  /** Suscriptores activos (diagnóstico/pruebas). */
  listenerCount(tenantId?: string): number
  close(): Promise<void>
}

/**
 * canal GLOBAL (no de un tenant) que avisa «cambió algo que puede verse en el portal». Lo
 * escucha la micro-caché pública (`modules/public/response-cache.ts`) para vaciarse al instante.
 * Solo lleva el id del tenant (nada del recurso). Mismas garantías: se entrega al confirmar.
 */
export const PUBLIC_CATALOG_CHANNEL = 'public_catalog'
const CATALOG_EVENTS: ReadonlySet<RealtimeEventType> = new Set(['property.updated'])

export async function publishEvent<T extends RealtimeEventType>(
  tx: Tx,
  tenantId: string,
  type: T,
  data: RealtimeEventData<T>,
): Promise<void> {
  const event = { id: randomUUID(), type, tenantId, at: new Date().toISOString(), data }
  const payload = JSON.stringify(event)
  if (Buffer.byteLength(payload) > 7900)
    throw new Error(`Evento ${type} demasiado grande para NOTIFY`)
  await tx.execute(sql`select pg_notify(${tenantChannel(tenantId)}, ${payload})`)
  if (CATALOG_EVENTS.has(type)) {
    await tx.execute(sql`select pg_notify(${PUBLIC_CATALOG_CHANNEL}, ${tenantId})`)
  }
}

interface ChannelState {
  listeners: Set<Listener>
  unlisten: Promise<() => Promise<void>>
}

/** `sqlClient` = cliente postgres.js dedicado (puede ser el del pool de app_user). */
export function createRealtimeHub(sqlClient: postgres.Sql, logger: Logger): RealtimeHub {
  const log = logger.child({ module: 'realtime' })
  const channels = new Map<string, ChannelState>()

  const dispatch = (tenantId: string, raw: string) => {
    const state = channels.get(tenantId)
    if (!state) return
    let event: RealtimeEvent
    try {
      event = JSON.parse(raw) as RealtimeEvent
    } catch {
      log.warn({ tenantId }, 'evento NOTIFY ilegible descartado')
      return
    }
    if (event.tenantId !== tenantId) {
      log.error({ tenantId }, 'evento con tenant distinto al del canal: descartado')
      return
    }
    for (const l of state.listeners) {
      try {
        l(event)
      } catch (err) {
        log.warn({ err }, 'listener SSE falló')
      }
    }
  }

  return {
    async subscribe(tenantId, listener) {
      let state = channels.get(tenantId)
      if (!state) {
        const channel = tenantChannel(tenantId)
        const unlisten = sqlClient
          .listen(channel, (payload) => dispatch(tenantId, payload))
          .then((meta) => meta.unlisten)
        state = { listeners: new Set(), unlisten }
        channels.set(tenantId, state)
        unlisten.catch((err) => {
          log.error({ err, tenantId }, 'no se pudo escuchar el canal del tenant')
          channels.delete(tenantId)
        })
      }
      state.listeners.add(listener)
      await state.unlisten
      const current = state
      return async () => {
        current.listeners.delete(listener)
        if (current.listeners.size === 0 && channels.get(tenantId) === current) {
          channels.delete(tenantId)
          try {
            await (await current.unlisten)()
          } catch (err) {
            log.warn({ err, tenantId }, 'error al dejar de escuchar')
          }
        }
      }
    },
    listenerCount(tenantId) {
      if (tenantId) return channels.get(tenantId)?.listeners.size ?? 0
      let n = 0
      for (const s of channels.values()) n += s.listeners.size
      return n
    },
    async close() {
      const all = [...channels.values()]
      channels.clear()
      await Promise.allSettled(all.map(async (s) => (await s.unlisten)()))
    },
  }
}
