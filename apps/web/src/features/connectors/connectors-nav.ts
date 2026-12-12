import { KeyRound, MessageCircle, Plug } from 'lucide-react'
import type { SectionGroup, SectionMeta } from '@/components/shared/sectioned-page'
import { CONNECTOR_TAB_VIEW, CONNECTOR_TABS, type ConnectorTab } from './connectors-tabs'

/**
 * Conectores (`/conectores?tab=…`): todo lo que conecta la inmobiliaria con servicios
 * externos. Antes eran pestañas de Configuración (`whatsapp`, `integrations`, `api`).
 * Metadatos con iconos: solo los importan la página y la paleta (cargas diferidas). Lo que usa
 * la ruta y el menú lateral (bundle inicial) está en `connectors-tabs.ts`, sin iconos.
 */
export const CONNECTOR_TAB_META: Record<ConnectorTab, SectionMeta> = {
  channels: {
    label: 'Canales',
    description: 'WhatsApp, Instagram y Messenger: por dónde atiende el Empleado IA.',
    icon: MessageCircle,
    // Exige `settings:read` (el asesor lo ve en solo lectura). Solo lectura tiene `whatsapp:read`
    // para la bandeja de conversaciones, no para esta sección.
    view: CONNECTOR_TAB_VIEW.channels,
    manage: 'whatsapp:manage',
    keywords: 'canales whatsapp instagram messenger facebook número qr evolution meta twilio',
  },
  integrations: {
    label: 'Integraciones',
    description: 'Correo, Wasi, Notion, Stripe, Meta y Twilio.',
    icon: Plug,
    view: CONNECTOR_TAB_VIEW.integrations,
    manage: 'integrations:manage',
    keywords: 'wasi notion correo smtp stripe twilio meta',
  },
  api: {
    label: 'API keys y webhooks',
    description:
      'Claves para conectar tus sistemas con la API y avisos automáticos (webhooks) a tus servidores.',
    icon: KeyRound,
    view: CONNECTOR_TAB_VIEW.api,
    manage: 'api_keys:manage',
    keywords: 'claves token desarrolladores webhooks eventos firma',
  },
}

export const CONNECTOR_GROUPS: SectionGroup<ConnectorTab>[] = [
  { id: 'connectors', tabs: CONNECTOR_TABS },
]
