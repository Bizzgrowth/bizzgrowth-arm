import {
  maskEmail,
  maskPhone,
  PUBLIC_API_OPERATIONS,
  publicApiRoutePattern,
  RESOURCE_VISIBILITY,
  routePermission,
  type UserRole,
} from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { formatPhone } from '@/components/shared/formatters'
import type { SectionMeta } from '@/components/shared/sectioned-page'
import { ACCOUNT_TAB_META } from '@/features/account/account-nav'
import { ACCOUNT_TABS } from '@/features/account/account-tabs'
import { ASSISTANT_TAB_VIEW, ASSISTANT_TABS } from '@/features/assistant-config/tabs'
import { CONNECTOR_TAB_META } from '@/features/connectors/connectors-nav'
import { CONNECTOR_TABS } from '@/features/connectors/connectors-tabs'
import { SETTINGS_TAB_META } from '@/features/settings/settings-nav'
import { SETTINGS_ACCESS, SETTINGS_TABS } from '@/features/settings/settings-tab-ids'
import { NAV_ITEMS, navItemVisible } from '@/features/shell/nav-items'
import { can } from '../../../src/features/auth/permissions'

/*
 * Paridad UI ↔ API: la web decide qué mostrar con la MISMA matriz que aplica la API.
 * Lo que la API responde 404 (módulo oculto para el rol) no aparece en menús ni pestañas, y lo
 * que la API enmascara no ofrece acciones de contacto.
 */

const visibleNav = (role: UserRole) =>
  NAV_ITEMS.filter((i) => navItemVisible(i, (p) => can(role, p))).map((i) => i.to)

const visibleOf =
  <T extends string>(tabs: readonly T[], meta: Record<T, SectionMeta>) =>
  (role: UserRole) =>
    tabs.filter((t) => {
      const view = meta[t].view
      return !view || can(role, view)
    })

const visibleTabs = visibleOf(SETTINGS_TABS, SETTINGS_TAB_META)
const visibleConnectors = visibleOf(CONNECTOR_TABS, CONNECTOR_TAB_META)
const visibleAccount = visibleOf(ACCOUNT_TABS, ACCOUNT_TAB_META)
const visibleAssistant = (role: UserRole) =>
  ASSISTANT_TABS.filter((t) => can(role, ASSISTANT_TAB_VIEW[t]))

describe('menú principal por rol', () => {
  it('cada módulo del menú declara el permiso de visibilidad de su recurso', () => {
    const expected: Record<string, string> = {
      '/dashboard': RESOURCE_VISIBILITY.dashboard,
      // La bandeja de conversaciones (mismo permiso que `/v1/inbox`).
      '/bandeja': RESOURCE_VISIBILITY.conversations,
      '/properties': RESOURCE_VISIBILITY.properties,
      '/leads': RESOURCE_VISIBILITY.leads,
      '/escalations': RESOURCE_VISIBILITY.escalations,
      '/appointments': RESOURCE_VISIBILITY.appointments,
      '/owners': RESOURCE_VISIBILITY.owners,
      '/monitor': RESOURCE_VISIBILITY.monitor,
      // Importar entra al menú con el mismo permiso que su ruta y la API.
      '/imports': RESOURCE_VISIBILITY.imports,
    }
    // Módulos con secciones de permisos distintos: visibles con AL MENOS uno.
    const anyOf: Record<string, readonly string[]> = {
      '/empleado-ia': ASSISTANT_TABS.map((t) => ASSISTANT_TAB_VIEW[t]),
      '/conectores': CONNECTOR_TABS.flatMap((t) => CONNECTOR_TAB_META[t].view ?? []),
      '/settings': SETTINGS_ACCESS,
    }
    for (const item of NAV_ITEMS) {
      if (anyOf[item.to]) {
        expect(item.permission, item.to).toBeUndefined()
        expect([...(item.anyOf ?? [])].sort(), item.to).toEqual([...new Set(anyOf[item.to])].sort())
        continue
      }
      expect(item.permission, item.to).toBe(expected[item.to])
    }
  })

  it('admin ve todo; agent y read_only no ven Monitor; read_only tampoco los módulos de ajustes', () => {
    expect(visibleNav('admin')).toEqual(
      expect.arrayContaining(['/monitor', '/settings', '/conectores', '/empleado-ia']),
    )
    expect(visibleNav('agent')).toEqual(
      expect.arrayContaining(['/dashboard', '/properties', '/leads', '/settings', '/conectores']),
    )
    expect(visibleNav('agent')).toContain('/empleado-ia')
    for (const role of ['agent', 'read_only'] as const) {
      expect(visibleNav(role)).not.toContain('/monitor')
    }
    expect(visibleNav('read_only')).toEqual(
      expect.arrayContaining(['/dashboard', '/properties', '/leads']),
    )
    for (const to of ['/settings', '/conectores', '/empleado-ia'] as const) {
      expect(visibleNav('read_only')).not.toContain(to)
    }
  })

  it('lo que el menú muestra, la API lo responde (GET del listado permitido por la matriz)', () => {
    const listRoute: Record<string, string> = {
      '/properties': '/v1/properties',
      '/leads': '/v1/leads',
      '/escalations': '/v1/escalations',
      '/appointments': '/v1/appointments',
      '/owners': '/v1/owners',
      '/monitor': '/v1/monitor/tool-health',
      '/dashboard': '/v1/dashboard/stats',
    }
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      for (const [to, api] of Object.entries(listRoute)) {
        const permission = routePermission('GET', api)
        expect(permission, api).toBeDefined()
        if (!permission) continue
        expect(visibleNav(role).includes(to as never), `${role} ${to}`).toBe(can(role, permission))
      }
    }
  })
})

describe('secciones por rol (mismos permisos que antes, en su módulo)', () => {
  it('admin: todas las secciones de cada módulo', () => {
    expect(visibleTabs('admin')).toEqual([...SETTINGS_TABS])
    expect(visibleConnectors('admin')).toEqual([...CONNECTOR_TABS])
    expect(visibleAssistant('admin')).toEqual([...ASSISTANT_TABS])
    expect(visibleAccount('admin')).toEqual([...ACCOUNT_TABS])
  })

  it('agent: lo que veía antes, repartido; sin facturación, notificaciones, API keys, integraciones ni automatizaciones', () => {
    // Ve los límites y las etiquetas de la Bandeja (sin editarlos).
    expect(visibleTabs('agent')).toEqual(['general', 'team', 'inbox', 'privacy'])
    // El asesor ve Canales (estado de las bandejas, sin acciones ni datos técnicos).
    expect(visibleConnectors('agent')).toEqual(['channels'])
    // Antes Configuración › Documentos: sube y borra documentos; nada del flujo.
    expect(visibleAssistant('agent')).toEqual(['knowledge'])
    expect(visibleAccount('agent')).toEqual(['profile', 'security', 'preferences'])
  })

  it('read_only: solo "Mi cuenta" (su `whatsapp:read` es para la bandeja, no para Canales)', () => {
    expect(visibleTabs('read_only')).toEqual([])
    expect(visibleConnectors('read_only')).toEqual([])
    expect(visibleAssistant('read_only')).toEqual([])
    expect(visibleAccount('read_only')).toEqual(['profile', 'security', 'preferences'])
  })
})

describe('campos enmascarados por la API', () => {
  it('formatPhone conserva el valor enmascarado (sin reformatear ni enlazar)', () => {
    const masked = maskPhone('+573001234567')
    expect(formatPhone(masked)).toBe(masked)
    expect(formatPhone('+573001234567')).toBe('+57 300 123 4567')
    expect(maskEmail('ana@correo.co')).toBe('a•••@•••')
  })

  it('las API keys solo operan rutas del registro público, todas con permiso declarado', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      expect(routePermission(op.method, publicApiRoutePattern(op)), op.id).toBeDefined()
    }
  })
})
