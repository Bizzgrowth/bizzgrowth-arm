import { Palette, ShieldCheck, UserRound } from 'lucide-react'
import type { SectionGroup, SectionMeta } from '@/components/shared/sectioned-page'
import { ACCOUNT_TABS, type AccountTab } from './account-tabs'

/**
 * Mi cuenta (`/mi-cuenta?tab=…`): lo que es SOLO tuyo. Todos los roles la ven (sin `view`).
 * Metadatos con iconos (cargas diferidas); la ruta usa `account-tabs.ts`, sin iconos.
 */
export const ACCOUNT_TAB_META: Record<AccountTab, SectionMeta> = {
  profile: {
    label: 'Perfil',
    description: 'Tu nombre y tus datos de contacto dentro del equipo.',
    icon: UserRound,
    keywords: 'nombre teléfono avatar foto',
  },
  security: {
    label: 'Seguridad',
    description:
      'Verificación en dos pasos, contraseña, sesiones abiertas y actividad de tu cuenta.',
    icon: ShieldCheck,
    keywords: 'contraseña password sesiones 2fa doble factor verificación dispositivos',
  },
  preferences: {
    label: 'Preferencias',
    description: 'Apariencia y comportamiento de la interfaz en este dispositivo.',
    icon: Palette,
    keywords: 'apariencia tema oscuro claro menú',
  },
}

export const ACCOUNT_GROUPS: SectionGroup<AccountTab>[] = [
  { id: 'account', label: 'Mi cuenta', tabs: ACCOUNT_TABS },
]
