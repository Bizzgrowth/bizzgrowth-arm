import {
  type ExternalSyncProvider,
  integrationSchemas,
  isAllowedWasiApiUrl,
  WASI_DEFAULT_API_URL,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import type { AppDeps } from '../../context'
import { createNotionClient, type NotionClient } from '../../integrations/notion/client'
import { createWasiClient, type WasiClient } from '../../integrations/wasi/client'
import { effectiveIntegration } from '../integrations/service'

/*
 * Configuración de sincronización de una inmobiliaria. Solo cuenta la configuración PROPIA
 * (`source: 'tenant'`): la global del servidor (env) es una sola cuenta y mezclaría las
 * propiedades de todas las inmobiliarias en ella. Sin credenciales → null ("no configurada").
 */

export type WasiSyncConfig = z.infer<typeof integrationSchemas.wasi.config>
export type NotionSyncConfig = z.infer<typeof integrationSchemas.notion.config>

type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data'>

export interface WasiTarget {
  provider: 'wasi'
  autoSync: boolean
  config: WasiSyncConfig
  client: WasiClient
}

export interface NotionTarget {
  provider: 'notion'
  autoSync: boolean
  config: NotionSyncConfig
  client: NotionClient
}

export type SyncTarget = WasiTarget | NotionTarget

/** ¿Lista para sincronizar? (credenciales propias, habilitada y completa). */
export async function syncTarget(
  deps: Deps,
  tenantId: string,
  provider: ExternalSyncProvider,
): Promise<SyncTarget | null> {
  const eff = await effectiveIntegration(deps, tenantId, provider)
  if (!eff.configured || eff.source !== 'tenant') return null
  const token = eff.secrets.token
  if (!token) return null
  const f = deps.integrations.fetch
  if (provider === 'wasi') {
    const parsed = integrationSchemas.wasi.config.safeParse(eff.config)
    if (!parsed.success) return null
    const config = parsed.data
    const apiUrl = config.api_url ?? WASI_DEFAULT_API_URL
    // SEC-02: solo https de wasi.co (el token y las fotos viajan a esa URL).
    if (!isAllowedWasiApiUrl(apiUrl)) return null
    return {
      provider,
      autoSync: config.sync_enabled === true,
      config,
      client: createWasiClient({ apiUrl, idCompany: config.id_company, token }, f),
    }
  }
  const parsed = integrationSchemas.notion.config.safeParse(eff.config)
  if (!parsed.success || !parsed.data.owners_database_id) return null
  const config = parsed.data
  return {
    provider,
    autoSync: config.sync_enabled === true,
    config,
    client: createNotionClient(
      {
        token,
        propertiesDatabaseId: config.database_id,
        ownersDatabaseId: config.owners_database_id ?? '',
        propertyMap: config.property_map,
        ownerMap: config.owner_map,
        relationProperty: config.relation_property,
      },
      f,
    ),
  }
}
