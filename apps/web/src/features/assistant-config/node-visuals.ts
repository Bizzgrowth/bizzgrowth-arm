import type { AssistantNodeGroup, AssistantNodeId } from '@inmobiliaria/contracts'
import {
  BellRing,
  BookOpen,
  Brain,
  CalendarPlus,
  Clock,
  Hand,
  ListChecks,
  type LucideIcon,
  MessageCircleHeart,
  Search,
  ShieldCheck,
  UserRoundCheck,
} from 'lucide-react'

/** Icono de cada nodo (el nombre de lucide vive en `contracts/assistant/nodes.ts`). */
export const NODE_ICONS: Record<AssistantNodeId, LucideIcon> = {
  welcome: Hand,
  hours: Clock,
  qualification: ListChecks,
  search: Search,
  scheduling: CalendarPlus,
  reminders: BellRing,
  escalation: UserRoundCheck,
  knowledge: BookOpen,
  memory: Brain,
  rules: ShieldCheck,
  style: MessageCircleHeart,
}

/**
 * Color por grupo: flujo = primario, transversal = informativo, marco = dorado. Clases propias
 * `ac-*` de `assistant-config.css` (chunk diferido: no suman al CSS inicial del panel).
 */
export const GROUP_TONE: Record<
  AssistantNodeGroup,
  { tile: string; accent: string; ring: string }
> = {
  flow: {
    tile: 'ac-tile ac-tone-flow',
    accent: 'ac-bar ac-tone-flow',
    ring: 'ac-ring ac-tone-flow',
  },
  transversal: {
    tile: 'ac-tile ac-tone-transversal',
    accent: 'ac-bar ac-tone-transversal',
    ring: 'ac-ring ac-tone-transversal',
  },
  frame: {
    tile: 'ac-tile ac-tone-frame',
    accent: 'ac-bar ac-tone-frame',
    ring: 'ac-ring ac-tone-frame',
  },
}
