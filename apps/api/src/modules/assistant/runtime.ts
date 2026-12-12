import {
  type AssistantConfig,
  assistantConfigFromLegacy,
  parseAssistantConfig,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { API_CONSTANTS } from '../../config/constants'
import type { Tx } from '../../db/client'
import type { DataAccess } from '../../db/tenant'
import { botCtx } from '../messaging/store'
import * as repo from './repo'

/*
 * LECTURA EN CALIENTE de la configuración PUBLICADA del asistente (ASISTENTE-CONFIGURABLE.md
 * §4.2), para el pipeline, el chat de prueba y las evaluaciones (paquete B).
 *
 *  1. `assistant_published_version_id()` (1 fila por clave primaria): el puntero, en CADA turno.
 *  2. Caché en proceso por id de versión (LRU, `ASSISTANT_CONFIG_CACHE_SIZE`): una versión es
 *     inmutable, así que una entrada nunca queda vieja; publicar o volver atrás cambia el puntero
 *     y el siguiente turno lee la nueva en todas las réplicas, sin invalidar ni avisar.
 *  3. Sin versión publicada (inmobiliaria que aún no abrió el módulo y nació después de la
 *     migración 0282): valores por defecto + configuración anterior (`bot_prompt`, saludo,
 *     recordatorios), sin escribir nada.
 * El rol del pipeline (`agent` de sistema) NO lee las tablas del asistente: usa las funciones
 * SECURITY DEFINER de 0281, que devuelven solo la versión publicada del tenant de la transacción.
 * El objeto devuelto está CONGELADO (compartido entre turnos): no mutarlo; copiar si hace falta.
 */

export interface PublishedAssistantConfig {
  /** `published` = versión publicada; `default` = sin versión (por defecto + datos anteriores). */
  source: 'published' | 'default'
  version: { id: string; number: number; schemaVersion: number } | null
  config: AssistantConfig
}

interface Entry {
  tenantId: string
  value: PublishedAssistantConfig
}

const cache = new Map<string, Entry>()

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

function remember(versionId: string, entry: Entry): void {
  cache.delete(versionId)
  cache.set(versionId, entry)
  while (cache.size > API_CONSTANTS.ASSISTANT_CONFIG_CACHE_SIZE) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/** Solo pruebas: vacía la caché y expone su tamaño. */
export const assistantConfigCache = {
  clear: () => cache.clear(),
  size: () => cache.size,
  has: (versionId: string) => cache.has(versionId),
}

/**
 * Configuración publicada del tenant de la transacción `tx` (RLS con contexto del tenant; en el
 * pipeline, `botCtx(tenantId)`). Úsala dentro de una transacción ya abierta del turno.
 */
export async function readPublishedAssistantConfig(
  tx: Tx,
  tenantId: string,
): Promise<PublishedAssistantConfig> {
  const [pointer] = [
    ...(await tx.execute<{ id: string | null }>(
      sql`select public.assistant_published_version_id() as id`,
    )),
  ]
  const versionId = pointer?.id ?? null
  const hit = versionId ? cache.get(versionId) : undefined
  if (versionId && hit && hit.tenantId === tenantId) {
    remember(versionId, hit)
    return hit.value
  }
  const [row] = versionId
    ? [
        ...(await tx.execute<RuntimeRow>(
          sql`select version_id, number, schema_version, config from public.assistant_runtime_config()`,
        )),
      ]
    : []
  if (!row) {
    const { config } = assistantConfigFromLegacy(await repo.legacyData(tx, tenantId))
    return deepFreeze({ source: 'default', version: null, config })
  }
  // `row` es siempre la publicada vigente (si se publicó entre las dos lecturas, la más nueva).
  const value = deepFreeze<PublishedAssistantConfig>({
    source: 'published',
    version: { id: row.version_id, number: row.number, schemaVersion: row.schema_version },
    config: parseAssistantConfig(row.config).config,
  })
  remember(row.version_id, { tenantId, value })
  return value
}

type RuntimeRow = {
  version_id: string
  number: number
  schema_version: number
  config: unknown
}

/**
 * Lo mismo en su propia transacción de solo lectura con el contexto del bot (`agent`, sin
 * usuario). Contrato para el paquete B: `getPublishedAssistantConfig(deps.data, tenantId)`.
 */
export function getPublishedAssistantConfig(
  data: Pick<DataAccess, 'withTenant'>,
  tenantId: string,
): Promise<PublishedAssistantConfig> {
  return data.withTenant(botCtx(tenantId), (tx) => readPublishedAssistantConfig(tx, tenantId), {
    readOnly: true,
  })
}
