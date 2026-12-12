import type { ChannelType } from '@inmobiliaria/contracts'
import { or } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { excludedContacts } from '../../db/schema'
import {
  identityKeys,
  leadWhatsappAddress,
  parseSenderKey,
} from '../../integrations/whatsapp/identity'
import type { ContactIdentity } from '../data-rights/contact-hash'
import { exclusionMatch, upsertExclusion } from '../data-rights/exclusion'

/*
 * «NO CONTACTAR» (baja de los mensajes proactivos, Ley 2300 de 2023 art. 3 y 2): una sola
 * fuente para TODO lo que la plataforma le escribe a un cliente sin que él acabe de escribir
 * (recordatorios, avisos de cambios de su cita, seguimiento, encuesta, reintentos de esos envíos).
 *
 * La marca es una fila de `excluded_contacts` (huella + teléfono/LID en claro, como las
 * revocaciones). Cualquier nivel frena los proactivos: `opt_out` («no me escriban más», solo frena
 * proactivos: sus preguntas se siguen respondiendo), `manual`, `revocation` y `suppression`.
 * La pone el Empleado IA cuando el cliente lo pide en cualquier idioma (`actualizar_lead` con
 * `no_contactar`, la IA decide la intención), el equipo desde el panel (Contactos excluidos) o el
 * flujo de la Ley 1581 (revocatoria/supresión).
 *
 * Se busca por TODAS las identidades del cliente (teléfono, LID, BSUID, cuenta de
 * Instagram/Messenger): un cliente con el número oculto o sin teléfono también queda cubierto.
 */

export interface NoContactLead {
  phone: string | null
  /** Dirección de WhatsApp para escribirle (teléfono, `<lid>@lid` o BSUID), si se conoce. */
  address?: string | null
  whatsappLid?: string | null
  whatsappBsuid?: string | null
  channel: string | null
  channelUserId: string | null
}

/** Todas las identidades por las que el cliente puede estar en la lista. */
export function leadIdentities(lead: NoContactLead): ContactIdentity[] {
  const ids: ContactIdentity[] = []
  const push = (channel: ChannelType, id: string | null | undefined) => {
    if (id && !ids.some((i) => i.channel === channel && i.id === id)) ids.push({ channel, id })
  }
  push('whatsapp', lead.phone)
  const keys = [
    ...identityKeys({
      phone: lead.phone,
      lid: lead.whatsappLid ?? null,
      bsuid: lead.whatsappBsuid ?? null,
    }),
    ...identityKeys(parseSenderKey(lead.address)),
  ]
  for (const key of keys) push('whatsapp', key)
  if (lead.channel && lead.channel !== 'whatsapp') {
    push(lead.channel as ChannelType, lead.channelUserId)
  }
  return ids
}

/** ¿El cliente está en la lista (cualquier nivel)? Entonces no se le escribe proactivamente. */
export async function hasNoContact(
  tx: Tx,
  tenantId: string,
  ids: readonly ContactIdentity[],
  keys: readonly Buffer[],
): Promise<boolean> {
  if (ids.length === 0) return false
  const [row] = await tx
    .select({ id: excludedContacts.id })
    .from(excludedContacts)
    .where(or(...ids.map((i) => exclusionMatch(tenantId, i, keys))))
    .limit(1)
  return Boolean(row)
}

/** Identidad principal del cliente para guardar la marca (la misma con la que se le escribe). */
function primaryIdentity(lead: NoContactLead): ContactIdentity | null {
  if (lead.channel && lead.channel !== 'whatsapp') {
    return lead.channelUserId
      ? { channel: lead.channel as ChannelType, id: lead.channelUserId }
      : null
  }
  const address =
    lead.address ??
    leadWhatsappAddress({
      phone: lead.phone,
      whatsappLid: lead.whatsappLid ?? null,
      whatsappBsuid: lead.whatsappBsuid ?? null,
    })
  return address ? { channel: 'whatsapp', id: address } : null
}

/**
 * Marca «no contactar» (`opt_out`). Nunca baja de nivel una exclusión más fuerte (manual,
 * revocatoria o supresión). Devuelve false si el cliente no tiene ninguna identidad utilizable.
 */
export async function markNoContact(
  tx: Tx,
  m: { tenantId: string; lead: NoContactLead; name: string | null; keys: readonly Buffer[] },
  reason: string,
): Promise<boolean> {
  const identity = primaryIdentity(m.lead)
  if (!identity) return false
  await upsertExclusion(tx, {
    tenantId: m.tenantId,
    identity,
    keys: m.keys,
    source: 'opt_out',
    name: m.name,
    reason,
    createdBy: null,
  })
  return true
}
