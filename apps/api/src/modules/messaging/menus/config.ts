import {
  type AssistantMenusConfig,
  type AssistantMenusState,
  assistantMenusConfigSchema,
  defaultAssistantMenusConfig,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import type { Tx } from '../../../db/client'
import { messageFormats } from '../../../db/schema'
import { audit } from '../../../lib/audit'
import type { Scope } from '../../../lib/scope'
import { botCtx } from '../store'

/*
 * «Mensajes con opciones» de cada inmobiliaria (`message_formats`, kind
 * `assistant_menus`). Sin fila = valores por defecto del código. Se leen en cada turno (sin
 * caché): un cambio en el panel aplica en el siguiente mensaje. Un documento guardado que ya no
 * valide (p. ej. tras cambiar un límite) cae a los valores por defecto con aviso en el registro:
 * nunca rompe el turno.
 */

const KIND = 'assistant_menus'

type Deps = Pick<AppDeps, 'data' | 'logger'>

export function parseMenusConfig(raw: unknown): { config: AssistantMenusConfig; valid: boolean } {
  const r = assistantMenusConfigSchema.safeParse(raw ?? {})
  return r.success
    ? { config: r.data, valid: true }
    : { config: defaultAssistantMenusConfig(), valid: false }
}

async function readRow(tx: Tx, tenantId: string) {
  const [row] = await tx
    .select({ config: messageFormats.config, updatedAt: messageFormats.updatedAt })
    .from(messageFormats)
    .where(and(eq(messageFormats.tenantId, tenantId), eq(messageFormats.kind, KIND)))
  return row ?? null
}

/** Configuración de la inmobiliaria con el contexto del Empleado IA (pipeline). */
export async function loadMenusConfig(deps: Deps, tenantId: string): Promise<AssistantMenusConfig> {
  const row = await deps.data.withTenant(botCtx(tenantId), (tx) => readRow(tx, tenantId))
  const parsed = parseMenusConfig(row?.config)
  if (row && !parsed.valid) {
    deps.logger.warn(
      { tenantId, code: 'MENUS_CONFIG_INVALID' },
      'menús de opciones guardados no válidos: se usan los valores por defecto',
    )
  }
  return parsed.config
}

export async function getMenusState(scope: Scope): Promise<AssistantMenusState> {
  const tenantId = scope.auth.tenant.id
  const row = await scope.db.read((tx: Tx) => readRow(tx, tenantId))
  return {
    config: parseMenusConfig(row?.config).config,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

/** Guarda (validado por la ruta con `assistantMenusConfigSchema`) y deja auditoría. */
export async function putMenusConfig(
  scope: Scope,
  input: AssistantMenusConfig,
): Promise<AssistantMenusState> {
  const tenantId = scope.auth.tenant.id
  await scope.db.run(async (tx) => {
    const before = await readRow(tx, tenantId)
    await tx
      .insert(messageFormats)
      .values({ tenantId, kind: KIND, config: input })
      .onConflictDoUpdate({
        target: [messageFormats.tenantId, messageFormats.kind],
        set: { config: input },
      })
    await audit(tx, scope, {
      action: 'assistant.menus_updated',
      entity: 'message_formats',
      entityId: tenantId,
      diff: {
        enabled: input.enabled,
        menus: Object.fromEntries(Object.entries(input.menus).map(([k, m]) => [k, m.enabled])),
        numbering: input.qr.numbering,
        first_save: !before,
      },
    })
  })
  return getMenusState(scope)
}
