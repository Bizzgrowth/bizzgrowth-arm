import type { PlatformRequestStatus, TenantStatus } from '@inmobiliaria/contracts'
import type { VariantProps } from 'class-variance-authority'
import type { badgeVariants } from '@/components/ui/badge'

type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>

export const REQUEST_STATUS_LABELS: Record<PlatformRequestStatus, string> = {
  new: 'Nueva',
  contacted: 'Contactada',
  approved: 'Aprobada',
  rejected: 'Rechazada',
}

export const REQUEST_STATUS_BADGE: Record<PlatformRequestStatus, BadgeVariant> = {
  new: 'soft',
  contacted: 'warning',
  approved: 'success',
  rejected: 'secondary',
}

/** Punto de color del filtro por estado. */
export const REQUEST_STATUS_DOT: Record<PlatformRequestStatus, string> = {
  new: 'bg-primary',
  contacted: 'bg-warning',
  approved: 'bg-success',
  rejected: 'bg-muted-foreground/60',
}

export const TENANT_STATUS_LABELS: Record<TenantStatus, string> = {
  active: 'Activa',
  suspended: 'Suspendida',
}

export const PROPERTY_RANGE_LABELS: Record<string, string> = {
  '1-20': '1 a 20 inmuebles',
  '21-100': '21 a 100 inmuebles',
  '101-500': '101 a 500 inmuebles',
  '500+': 'Más de 500 inmuebles',
}

export const PLATFORM_ACTION_LABELS: Record<string, string> = {
  'partner_request.status_changed': 'Cambió el estado de una solicitud',
  'partner_request.notes_updated': 'Actualizó las notas de una solicitud',
  'partner_request.approved': 'Aprobó una solicitud y creó la inmobiliaria',
  'tenant.created_by_platform': 'Creó la inmobiliaria',
  'tenant.suspended': 'Suspendió la inmobiliaria',
  'tenant.reactivated': 'Reactivó la inmobiliaria',
  'tenant.portal_enabled': 'Publicó sus inmuebles en el portal',
  'tenant.portal_disabled': 'Ocultó sus inmuebles del portal',
  'tenant.invite_resent': 'Reenvió la invitación del administrador',
  // Historial de (revisión previa, ya retirada en).
  'tenant.moderation_updated': 'Cambió la revisión previa de sus publicaciones',
  'property.moderation_approved': 'Aprobó una propiedad',
  'property.moderation_rejected': 'Rechazó una propiedad',
  'property_media.moderation_approved': 'Aprobó una foto o video',
  'property_media.moderation_rejected': 'Rechazó una foto o video',
  // Alertas del filtro y ocultación manual.
  'property.moderation_reviewed': 'Revisó las alertas de una propiedad',
  'property.moderation_hidden': 'Ocultó una propiedad',
  'property.moderation_unhidden': 'Volvió a mostrar una propiedad',
  // Proveedores de IA y avisos cuando la IA falla.
  'ai_provider.key_set': 'Conectó la clave de un proveedor de IA',
  'ai_provider.key_replaced': 'Cambió la clave de un proveedor de IA',
  'ai_provider.key_removed': 'Quitó la clave de un proveedor de IA',
  'ai_provider.updated': 'Encendió o apagó un proveedor de IA',
  'ai_routing.updated': 'Cambió la cadena de respaldo de la IA',
  'ai_price.updated': 'Editó el precio de un modelo de IA',
  'ai_alerts.window_updated': 'Cambió los minutos entre avisos de la IA',
  'ai_alert_target.created': 'Agregó un destino de los avisos de la IA',
  'ai_alert_target.updated': 'Editó un destino de los avisos de la IA',
  'ai_alert_target.deleted': 'Borró un destino de los avisos de la IA',
  'property_media.moderation_reviewed': 'Revisó la alerta de una foto o video',
  'property_media.moderation_hidden': 'Ocultó una foto o video',
  'property_media.moderation_unhidden': 'Volvió a mostrar una foto o video',
}

export function platformActionLabel(action: string): string {
  return PLATFORM_ACTION_LABELS[action] ?? action.replace(/[._]/g, ' ')
}
