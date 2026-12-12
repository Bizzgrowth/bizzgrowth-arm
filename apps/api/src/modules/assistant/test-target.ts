import { type AssistantTestTarget, assistantConfigFromLegacy } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { type TurnAssistant, turnAssistantOf } from './agent-request'
import * as repo from './repo'
import { getPublishedAssistantConfig } from './runtime'
import { readConfig } from './state'

/*
 * Qué configuración usa un turno de prueba: el BORRADOR del módulo, la PUBLICADA (la misma
 * lectura que el pipeline, `getPublishedAssistantConfig`) o una VERSIÓN elegida del historial.
 * Solo lectura: abrir "Probar" no siembra la v1 ni cambia nada. Una versión de otra inmobiliaria
 * es "inexistente" (mismo 404, la RLS y el filtro por tenant lo garantizan).
 */
export async function resolveTestTarget(
  deps: Pick<AppDeps, 'data'>,
  scope: Scope,
  target: AssistantTestTarget,
): Promise<TurnAssistant> {
  const tenantId = scope.auth.tenant.id
  if (target === 'published') {
    return turnAssistantOf(await getPublishedAssistantConfig(deps.data, tenantId))
  }
  return scope.db.read(async (tx) => {
    if (target === 'draft') {
      const row = await repo.findConfig(tx, tenantId)
      const config = row
        ? readConfig(row.draft).config
        : assistantConfigFromLegacy(await repo.legacyData(tx, tenantId)).config
      return { config, version: { id: null, number: null, mode: 'draft' } }
    }
    const version = await repo.findVersion(tx, tenantId, target)
    if (!version) throw errors.notFound('Versión')
    return {
      config: readConfig(version.config).config,
      version: { id: version.id, number: version.number, mode: 'version' },
    }
  })
}
