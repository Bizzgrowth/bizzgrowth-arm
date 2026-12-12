import {
  Activity,
  Cable,
  CalendarDays,
  FileUp,
  House,
  Inbox,
  LayoutDashboard,
  type LucideIcon,
  Settings,
  Siren,
  UserRound,
  Users,
} from 'lucide-react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { ASSISTANT_ACCESS } from '@/features/assistant-config/tabs'
import type { Permission } from '@/features/auth/permissions'
import { CONNECTORS_ACCESS } from '@/features/connectors/connectors-tabs'
import { SETTINGS_ACCESS } from '@/features/settings/settings-tab-ids'

export type NavPath =
  | '/dashboard'
  | '/bandeja'
  | '/properties'
  | '/leads'
  | '/escalations'
  | '/appointments'
  | '/owners'
  | '/settings'
  | '/monitor'
  | '/imports'
  | '/empleado-ia'
  | '/conectores'

export interface NavItem {
  to: NavPath
  label: string
  icon: LucideIcon
  /** Si se define, solo se muestra a quien tenga el permiso. */
  permission?: Permission
  /**
   * Módulos con secciones de permisos distintos (Configuración, Conectores, Empleado IA): se
   * muestra a quien tenga AL MENOS uno (la ruta aplica la misma regla con `requireAnyPermission`).
   */
  anyOf?: readonly Permission[]
  /** Palabras extra para la paleta de comandos. */
  keywords?: string
}

export interface NavGroup {
  /** Título del grupo; vacío = sin encabezado (bloque principal). */
  label: string
  items: NavItem[]
}

/**
 * Navegación principal del sidebar. Configuración NO va aquí: vive abajo del todo
 * (`SETTINGS_NAV_ITEM`), encima de la tarjeta de cuenta (que abre Mi cuenta). Facturación está
 * dentro de Configuración (`/settings?tab=billing`).
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: '',
    items: [
      {
        to: '/dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        permission: 'dashboard:read',
        keywords: 'inicio resumen kpi',
      },
      {
        // Chats de WhatsApp, Instagram y Messenger (contador de sin leer en el menú).
        to: '/bandeja',
        label: 'Bandeja',
        icon: Inbox,
        permission: 'conversations:read',
        keywords: 'conversaciones chats mensajes whatsapp instagram messenger responder',
      },
    ],
  },
  {
    label: 'Gestión',
    items: [
      {
        to: '/properties',
        label: 'Propiedades',
        icon: House,
        permission: 'properties:read',
        keywords: 'inmuebles casas apartamentos',
      },
      {
        to: '/leads',
        label: 'Leads',
        icon: Users,
        permission: 'leads:read',
        keywords: 'clientes prospectos embudo estados',
      },
      {
        to: '/escalations',
        label: 'Escalaciones',
        icon: Siren,
        permission: 'escalations:read',
        keywords: 'alertas empleado ia humano',
      },
      {
        to: '/appointments',
        label: 'Citas',
        icon: CalendarDays,
        permission: 'appointments:read',
        keywords: 'agenda visitas calendario',
      },
      {
        to: '/owners',
        label: 'Propietarios',
        icon: UserRound,
        permission: 'owners:read',
        keywords: 'dueños horarios',
      },
      {
        // Antes solo se llegaba desde los botones de Propiedades, Propietarios y Leads.
        to: '/imports',
        label: 'Importar',
        icon: FileUp,
        permission: 'imports:manage',
        keywords: 'importación masiva csv excel subir cargar archivo wasi',
      },
    ],
  },
  {
    label: 'Sistema',
    items: [
      {
        // Reglas, comportamiento y versiones (admin). + Conocimiento (el asesor) y
        // Automatizaciones.
        to: '/empleado-ia',
        label: 'Empleado IA',
        icon: EmployeeIaIcon,
        anyOf: ASSISTANT_ACCESS,
        keywords:
          'empleado ia agente prompt reglas nodos flujo instrucciones saludo publicar versiones probar conocimiento documentos automatizaciones',
      },
      {
        // Canales, integraciones y API keys con webhooks (antes en Configuración).
        to: '/conectores',
        label: 'Conectores',
        icon: Cable,
        anyOf: CONNECTORS_ACCESS,
        keywords:
          'conectores canales whatsapp instagram messenger integraciones wasi notion correo api keys webhooks',
      },
      {
        to: '/monitor',
        label: 'Monitor',
        icon: Activity,
        permission: 'monitor:view',
        keywords: 'ia logs salud',
      },
    ],
  },
]

/** Configuración (solo lo de la inmobiliaria): siempre al fondo, sobre la tarjeta de cuenta. */
export const SETTINGS_NAV_ITEM: NavItem = {
  to: '/settings',
  label: 'Configuración',
  icon: Settings,
  anyOf: SETTINGS_ACCESS,
  keywords: 'ajustes inmobiliaria equipo roles notificaciones bandeja privacidad facturación plan',
}

/** ¿El rol ve el ítem? (`permission` y/o `anyOf`; sin ninguno, todos). */
export function navItemVisible(item: NavItem, can: (p: Permission) => boolean): boolean {
  if (item.permission && !can(item.permission)) return false
  return !item.anyOf || item.anyOf.some((p) => can(p))
}

/** Todos los destinos (paleta de comandos, precarga y migas). */
export const NAV_ITEMS: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_NAV_ITEM]

export function navLabel(to: NavPath): string {
  return NAV_ITEMS.find((i) => i.to === to)?.label ?? ''
}
