import type { CONTACT_PREFERENCES } from '@inmobiliaria/contracts'
import { type LucideIcon, Mail, MessageCircle, Phone } from 'lucide-react'
import { CONTACT_PREFERENCE_LABELS } from '@/lib/labels'

export type ContactPreference = (typeof CONTACT_PREFERENCES)[number]

export const CONTACT_PREFERENCE_META: Record<
  ContactPreference,
  { label: string; icon: LucideIcon }
> = {
  whatsapp: { label: CONTACT_PREFERENCE_LABELS.whatsapp, icon: MessageCircle },
  call: { label: CONTACT_PREFERENCE_LABELS.call, icon: Phone },
  email: { label: CONTACT_PREFERENCE_LABELS.email, icon: Mail },
}

export const CONTACT_PREFERENCE_ORDER: readonly ContactPreference[] = ['whatsapp', 'call', 'email']

/** Iconos compactos de las preferencias de contacto (con texto accesible). */
export function ContactPreferenceIcons({ value }: { value: readonly ContactPreference[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {CONTACT_PREFERENCE_ORDER.filter((p) => value.includes(p)).map((p) => {
        const { icon: Icon, label } = CONTACT_PREFERENCE_META[p]
        return (
          <span
            key={p}
            title={label}
            className="flex size-6 items-center justify-center rounded-md bg-muted text-muted-foreground"
          >
            <Icon className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{label}</span>
          </span>
        )
      })}
    </span>
  )
}
