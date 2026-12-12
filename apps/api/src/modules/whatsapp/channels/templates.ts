import {
  type ChannelTemplates,
  type ChannelTemplatesInput,
  WHATSAPP_TEMPLATE_NAMES,
  type WhatsappProvider,
} from '@inmobiliaria/contracts'
import { audit } from '../../../lib/audit'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import {
  type ChannelDeps,
  type ChannelRow,
  type ChannelTypes,
  channelAad,
  decryptCredentials,
  getRow,
  patchRow,
  providerHttpError,
  toRuntime,
} from './shared'

// ---------------------------------------------------------------------------
// Plantillas: Content SIDs de Twilio
// ---------------------------------------------------------------------------

function contentSidsOf(row: ChannelRow, creds: Record<string, unknown> | null) {
  const sids =
    row.provider === 'twilio' && creds && typeof creds.contentSids === 'object'
      ? (creds.contentSids as Record<string, unknown>)
      : {}
  return WHATSAPP_TEMPLATE_NAMES.map((name) => ({
    name,
    contentSid: typeof sids[name] === 'string' ? (sids[name] as string) : null,
  }))
}

export async function channelTemplates(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  types?: ChannelTypes,
): Promise<ChannelTemplates> {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  // Las credenciales solo se descifran para leer los SID (no son secretos); nunca salen.
  const creds = scope.auth.role === 'admin' ? decryptCredentials(deps, row) : null
  return {
    provider: row.provider as WhatsappProvider,
    supportsContentSids: row.provider === 'twilio',
    templates: contentSidsOf(row, creds),
  }
}

/** Guarda los Content SIDs dentro de las credenciales cifradas del canal Twilio. */
export async function updateChannelTemplates(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  input: ChannelTemplatesInput,
  types?: ChannelTypes,
): Promise<ChannelTemplates> {
  const updated = await scope.db.run(async (tx) => {
    const row = await getRow(tx, id, types)
    if (row.provider !== 'twilio') {
      throw errors.badRequest('Solo los canales de Twilio usan Content SIDs')
    }
    const creds = decryptCredentials(deps, row)
    if (!creds)
      throw errors.invalidState('Conecta el canal de Twilio antes de configurar plantillas')
    const current = (
      typeof creds.contentSids === 'object' && creds.contentSids ? creds.contentSids : {}
    ) as Record<string, string>
    const next: Record<string, string> = { ...current }
    for (const [name, sid] of Object.entries(input.contentSids)) {
      if (sid) next[name] = sid
      else delete next[name]
    }
    const out = await patchRow(tx, id, {
      credentialsEncrypted: deps.cipher.encryptJson(
        { ...creds, contentSids: next },
        channelAad(row.tenantId, id),
      ),
    })
    await audit(tx, scope, {
      action: 'whatsapp_channel.templates_updated',
      entity: 'whatsapp_channel',
      entityId: id,
      diff: { templates: Object.keys(next).sort() },
    })
    return { row: out, sids: next }
  })
  return {
    provider: 'twilio',
    supportsContentSids: true,
    templates: contentSidsOf(updated.row, { contentSids: updated.sids }),
  }
}

export async function sendTestMessage(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  input: { to: string; text: string },
  types?: ChannelTypes,
) {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  if (row.status !== 'connected') throw errors.invalidState('El canal no está conectado')
  try {
    const res = await deps.integrations
      .providers(toRuntime(deps, row))
      .sendText(input.to, input.text)
    return { sent: true as const, messageId: res.messageId ?? '' }
  } catch (err) {
    throw providerHttpError(err)
  }
}
