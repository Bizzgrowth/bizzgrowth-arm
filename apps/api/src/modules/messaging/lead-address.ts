import { sql } from 'drizzle-orm'
import { leads } from '../../db/schema'

/**
 * dirección de WhatsApp de un lead en SQL (para los avisos que inicia la inmobiliaria:
 * recordatorios, cambios de cita). Teléfono si se conoce; si WhatsApp lo ocultó, el JID
 * `<lid>@lid` (Evolution) o el BSUID (Meta), que los proveedores aceptan como destino. Es la
 * misma clave que `leadWhatsappAddress` (integrations/whatsapp/identity.ts) y que la traza.
 * Solo para ENVIAR: para mostrarle el contacto al equipo se usa `leadContactLabel`.
 */
export const leadAddressSql = sql<
  string | null
>`coalesce(${leads.phone}, ${leads.whatsappLid} || '@lid', ${leads.whatsappBsuid})`
