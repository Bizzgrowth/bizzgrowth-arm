import { Bell, Building2, CreditCard, Inbox, ShieldCheck, Users } from 'lucide-react'
import type { SectionGroup, SectionMeta } from '@/components/shared/sectioned-page'
import { SETTINGS_TAB_VIEW, SETTINGS_TABS, type SettingsTab } from './settings-tab-ids'

/** Metadatos de cada sección de Configuración (los usan la página y la paleta de comandos). */
export const SETTINGS_TAB_META: Record<SettingsTab, SectionMeta> = {
  general: {
    label: 'General',
    description:
      'Datos de la inmobiliaria, logo, horario, portal público, contacto y mensaje de WhatsApp.',
    icon: Building2,
    view: SETTINGS_TAB_VIEW.general,
    manage: 'settings:manage',
    keywords: 'empresa logo horario catálogo portal público contacto mensaje whatsapp',
  },
  team: {
    label: 'Equipo y roles',
    description:
      'Invita a tu equipo, define qué puede hacer cada persona y si la verificación en dos pasos es obligatoria.',
    icon: Users,
    view: SETTINGS_TAB_VIEW.team,
    manage: 'team:manage',
    keywords: 'usuarios agentes asesores roles invitar permisos 2fa obligatoria',
  },
  notifications: {
    label: 'Notificaciones',
    description:
      'A quién avisa el Empleado IA (citas, atención, fallas), el resumen diario y los clientes calientes, y quién usa el copiloto del equipo.',
    icon: Bell,
    // Correos y celulares del equipo: solo el admin los ve y gestiona.
    view: SETTINGS_TAB_VIEW.notifications,
    manage: 'settings:manage',
    keywords:
      'avisos alertas ia falla citas atención equipo correo celular grupo whatsapp copiloto autorizadas mención resumen diario cliente caliente demanda',
  },
  inbox: {
    label: 'Bandeja',
    description:
      'Respuestas rápidas, etiquetas, adjuntos y notas de voz, eliminar para todos, límites contra spam y chats eliminados.',
    icon: Inbox,
    view: SETTINGS_TAB_VIEW.inbox,
    manage: 'settings:manage',
    keywords:
      'bandeja chats respuestas rápidas atajos etiquetas adjuntos fotos videos notas de voz grabación eliminar spam límites eliminados',
  },
  privacy: {
    label: 'Privacidad',
    description:
      'Contactos que el Empleado IA nunca debe responder y cómo se atienden los derechos de los titulares de datos.',
    icon: ShieldCheck,
    view: SETTINGS_TAB_VIEW.privacy,
    manage: 'excluded_contacts:write',
    keywords:
      'contactos excluidos bloqueados lista negra datos personales habeas data titulares supresión revocatoria',
  },
  billing: {
    label: 'Facturación',
    description: 'Tu plan, el estado de la suscripción y el consumo del mes.',
    icon: CreditCard,
    view: SETTINGS_TAB_VIEW.billing,
    manage: 'billing:manage',
    keywords: 'plan pago suscripción factura',
  },
}

export const SETTINGS_GROUPS: SectionGroup<SettingsTab>[] = [
  { id: 'org', label: 'Inmobiliaria', tabs: SETTINGS_TABS },
]
