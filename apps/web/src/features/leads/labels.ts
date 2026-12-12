import type { LeadSource, LeadStatus } from '@inmobiliaria/contracts'
import { formatPhone } from '@/components/shared/phone-input'
import {
  LEAD_OPERATION_LABELS,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  LEAD_URGENCY_LABELS,
  PROPERTY_TYPE_LABELS,
} from '@/lib/labels'

/*
 * Presentación de leads: las etiquetas salen de `@/lib/labels` (fuente única, sin Zod); aquí
 * se re-exportan con sus nombres históricos y se definen los tonos propios del módulo.
 */

export const STATUS_LABEL = LEAD_STATUS_LABELS

/** Punto de color por estado (chips del filtro, tarjetas, filas y menú de estado). */
export const STATUS_DOT: Record<LeadStatus, string> = {
  new: 'bg-info',
  qualified: 'bg-primary',
  contacted: 'bg-gold',
  interested: 'bg-warning',
  negotiating: 'bg-[oklch(0.6_0.17_300)]',
  won: 'bg-success',
  lost: 'bg-muted-foreground/60',
}

export const SOURCE_LABEL = LEAD_SOURCE_LABELS

export const SOURCE_VARIANT: Record<LeadSource, 'success' | 'soft' | 'secondary' | 'gold'> = {
  whatsapp: 'success',
  web: 'soft',
  manual: 'secondary',
  referral: 'gold',
  instagram: 'soft',
  messenger: 'soft',
  advisor: 'secondary',
}

export const URGENCY_LABEL = LEAD_URGENCY_LABELS

export const PROPERTY_TYPE_LABEL = PROPERTY_TYPE_LABELS

/** Lo que busca el cliente: "Compra"/"Arriendo" (no "Venta"). */
export const OPERATION_LABEL = LEAD_OPERATION_LABELS

/** Nivel del puntaje 0–100 (mismos umbrales que `scoreLabel` de la API). */
export function scoreLevel(score: number): string {
  if (score >= 80) return 'Muy alto'
  if (score >= 60) return 'Alto'
  if (score >= 40) return 'Medio'
  if (score >= 20) return 'Bajo'
  return 'Muy bajo'
}

/** Tono del puntaje 0–100. */
export function scoreTone(score: number): string {
  if (score >= 75) return 'bg-success/12 text-success'
  if (score >= 50) return 'bg-primary/10 text-primary'
  if (score >= 25) return 'bg-warning/18 text-warning-foreground dark:text-warning'
  return 'bg-muted text-muted-foreground'
}

/** Cliente de WhatsApp que escribe con el número oculto (LID o nombre de usuario). */
export const HIDDEN_NUMBER = 'Número oculto por WhatsApp'

/**
 * Segunda línea de contacto: teléfono; sin teléfono (Instagram/Messenger), su @usuario o el
 * canal. Vacío si ya se mostró como nombre.
 */
export function leadContactLine(lead: {
  name: string | null
  phone: string | null
  phoneHidden?: boolean
  channelHandle?: string | null
  channel?: string
}): string {
  if (!lead.name?.trim()) return ''
  if (lead.phone) return formatPhone(lead.phone)
  if (lead.phoneHidden) {
    return lead.channelHandle ? `${lead.channelHandle} · ${HIDDEN_NUMBER}` : HIDDEN_NUMBER
  }
  if (lead.channelHandle) return lead.channelHandle
  if (lead.channel === 'instagram') return 'Instagram · sin teléfono'
  if (lead.channel === 'messenger') return 'Messenger · sin teléfono'
  return formatPhone(lead.phone)
}

/**
 * Nombre del lead o, si no lo dio, su teléfono formateado (Instagram/Messenger sin teléfono:
 * su @usuario o el nombre del canal).
 */
export function leadDisplayName(lead: {
  name: string | null
  phone: string | null
  phoneHidden?: boolean
  channelHandle?: string | null
  channel?: string
}): string {
  const name = lead.name?.trim()
  if (name) return name
  if (lead.phone) return formatPhone(lead.phone)
  if (lead.channelHandle) return lead.channelHandle
  if (lead.phoneHidden) return 'Cliente de WhatsApp'
  if (lead.channel === 'instagram') return 'Cliente de Instagram'
  if (lead.channel === 'messenger') return 'Cliente de Messenger'
  return formatPhone(lead.phone)
}
