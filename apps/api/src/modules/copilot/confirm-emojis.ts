import {
  type CopilotConfirmConfig,
  type CopilotConfirmState,
  copilotConfirmConfigSchema,
  defaultCopilotConfirmConfig,
  emojiVote,
  isOnlyEmojis,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { messageFormats } from '../../db/schema'
import { audit } from '../../lib/audit'
import type { Scope } from '../../lib/scope'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { botCtx } from '../messaging/store'

/*
 * «Confirmar con emojis» de cada inmobiliaria (COPILOTO-REGLAS.md B7). Se guarda en
 * `message_formats` con el kind `copilot_confirm` (la misma tabla de formatos editables de  * RLS, solo admins escriben, nadie borra; migración 0492 suma el kind). Sin fila = valores por
 * defecto (👍 ✅ ✔️ 👌 / 👎 ❌ 🚫, como reacción y como mensaje). Se lee en CADA reacción y en
 * cada mensaje que es solo emojis (sin caché): un cambio en el panel rige desde el siguiente.
 *
 * Un emoji NUNCA llega a la IA: este módulo solo decide SÍ / NO / nada, y siempre DESPUÉS de los
 * filtros del copiloto (chat de esa inmobiliaria, encendido, persona autorizada; gate.ts).
 */

const KIND = 'copilot_confirm'

type Deps = Pick<PipelineDeps, 'data' | 'logger'>

export function parseConfirmConfig(raw: unknown): { config: CopilotConfirmConfig; valid: boolean } {
  const r = copilotConfirmConfigSchema.safeParse(raw ?? {})
  return r.success
    ? { config: r.data, valid: true }
    : { config: defaultCopilotConfirmConfig(), valid: false }
}

async function readRow(tx: Tx, tenantId: string) {
  const [row] = await tx
    .select({ config: messageFormats.config, updatedAt: messageFormats.updatedAt })
    .from(messageFormats)
    .where(and(eq(messageFormats.tenantId, tenantId), eq(messageFormats.kind, KIND)))
  return row ?? null
}

/** Configuración de la inmobiliaria (pipeline, con su RLS). Un documento inválido → por defecto. */
export async function loadConfirmConfig(
  deps: Deps,
  tenantId: string,
): Promise<CopilotConfirmConfig> {
  const row = await deps.data.withTenant(botCtx(tenantId), (tx) => readRow(tx, tenantId))
  const parsed = parseConfirmConfig(row?.config)
  if (row && !parsed.valid) {
    deps.logger.warn(
      { tenantId, code: 'COPILOT_CONFIRM_INVALID' },
      'emojis de confirmación guardados no válidos: se usan los valores por defecto',
    )
  }
  return parsed.config
}

/**
 * Mensaje de una persona ya autorizada (turn.ts): ¿es SOLO emojis? y, si «como mensaje» está
 * encendido, ¿vale como SÍ / NO? `only` sin `vote` = no se atiende (nunca va a la IA).
 */
export async function messageEmoji(
  deps: Deps,
  tenantId: string,
  text: string,
): Promise<{ only: boolean; vote: 'yes' | 'no' | null }> {
  if (!isOnlyEmojis(text)) return { only: false, vote: null }
  const config = await loadConfirmConfig(deps, tenantId)
  return { only: true, vote: config.asMessage ? emojiVote(text, config) : null }
}

export async function getConfirmState(scope: Scope): Promise<CopilotConfirmState> {
  const tenantId = scope.auth.tenant.id
  const row = await scope.db.read((tx: Tx) => readRow(tx, tenantId))
  return {
    config: parseConfirmConfig(row?.config).config,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

/** Guarda (validado por la ruta con `copilotConfirmConfigSchema`) y deja auditoría. */
export async function putConfirmConfig(
  scope: Scope,
  input: CopilotConfirmConfig,
): Promise<CopilotConfirmState> {
  const tenantId = scope.auth.tenant.id
  await scope.db.run(async (tx) => {
    const before = await readRow(tx, tenantId)
    const prev = parseConfirmConfig(before?.config).config
    await tx
      .insert(messageFormats)
      .values({ tenantId, kind: KIND, config: input })
      .onConflictDoUpdate({
        target: [messageFormats.tenantId, messageFormats.kind],
        set: { config: input },
      })
    await audit(tx, scope, {
      action: 'copilot.confirm_emojis_updated',
      entity: 'message_formats',
      entityId: tenantId,
      diff: {
        yes: { from: prev.yes.join(' '), to: input.yes.join(' ') },
        no: { from: prev.no.join(' '), to: input.no.join(' ') },
        asReaction: { from: prev.asReaction, to: input.asReaction },
        asMessage: { from: prev.asMessage, to: input.asMessage },
        first_save: !before,
      },
    })
  })
  return getConfirmState(scope)
}
