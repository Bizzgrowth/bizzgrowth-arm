import type { ChannelType } from '@inmobiliaria/contracts'
import { UserRound } from 'lucide-react'
import { useState } from 'react'
import { CHANNEL_LABEL, CHANNEL_TONE, ChannelGlyph } from '@/features/channels/channel-icon'
import { cn, contactInitials } from '@/lib/utils'
import { avatarSrc } from './avatar-src'
import './contact-avatar.css'

/*
 * Avatar del contacto (en la Bandeja y también en Leads: tarjeta, lista y detalle): su
 * foto de perfil GUARDADA (miniatura WebP de 128 px, carga perezosa) sobre las iniciales, que
 * quedan debajo mientras llega y si falla (caja de tamaño fijo: sin saltos). Sin letras en el
 * nombre, los 2 últimos dígitos del número; sin nada, una silueta (nunca «?»). El canal va en un
 * círculo pequeño abajo a la derecha.
 */

/** Lo que necesita del contacto (`InboxItem.lead` y `LeadListItem` lo cumplen tal cual). */
export interface AvatarContact {
  id: string
  name: string | null
  phone: string | null
  channelHandle: string | null
  channel: ChannelType
  avatarUrl: string | null
}

/** Degradados de las iniciales: clases de `contact-avatar.css` (en el chunk de quien lo usa). */
const TONES = [
  'contact-tone-1',
  'contact-tone-2',
  'contact-tone-3',
  'contact-tone-4',
  'contact-tone-5',
]

function toneFor(id: string): string {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length] ?? TONES[0] ?? ''
}

const SIZES = {
  sm: {
    box: 'size-8',
    px: 32,
    text: 'text-xs',
    icon: 'size-4',
    badge: 'size-3.5',
    glyph: 'size-2',
  },
  md: {
    box: 'size-10',
    px: 40,
    text: 'text-sm',
    icon: 'size-5',
    badge: 'size-4',
    glyph: 'size-2.5',
  },
  lg: {
    box: 'size-11',
    px: 44,
    text: 'text-sm',
    icon: 'size-5',
    badge: 'size-4',
    glyph: 'size-2.5',
  },
  xl: { box: 'size-14', px: 56, text: 'text-lg', icon: 'size-6', badge: 'size-5', glyph: 'size-3' },
} as const
export type ContactAvatarSize = keyof typeof SIZES

export function ContactAvatar({
  contact,
  size = 'md',
  className,
}: {
  contact: AvatarContact
  size?: ContactAvatarSize
  className?: string
}) {
  const src = avatarSrc(contact.avatarUrl)
  const [failed, setFailed] = useState<string | null>(null)
  const text = contactInitials({
    name: contact.name,
    handle: contact.channelHandle,
    phone: contact.phone,
  })
  const s = SIZES[size]
  return (
    <span className={cn('relative block shrink-0', s.box, className)}>
      <span
        aria-hidden="true"
        className={cn(
          'flex size-full items-center justify-center rounded-full font-semibold text-white shadow-xs',
          s.text,
          toneFor(contact.id),
        )}
      >
        {text || <UserRound className={s.icon} />}
      </span>
      {src && failed !== src && (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          width={s.px}
          height={s.px}
          loading="lazy"
          decoding="async"
          draggable={false}
          data-contact-photo
          onError={() => setFailed(src)}
          className="absolute inset-0 size-full rounded-full object-cover"
        />
      )}
      <span
        title={CHANNEL_LABEL[contact.channel]}
        className={cn(
          'absolute -right-1 -bottom-1 flex items-center justify-center rounded-full bg-card ring-2 ring-card',
          s.badge,
        )}
      >
        <span
          className={cn(
            'flex size-full items-center justify-center rounded-full',
            CHANNEL_TONE[contact.channel],
          )}
        >
          <ChannelGlyph channel={contact.channel} className={s.glyph} />
        </span>
      </span>
    </span>
  )
}
