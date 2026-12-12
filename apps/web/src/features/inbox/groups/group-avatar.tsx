import { UsersRound } from 'lucide-react'
import { cn, contactInitials } from '@/lib/utils'
import '@/components/shared/contact-avatar/contact-avatar.css'

/*
 * Avatares de los GRUPOS (iniciales del asunto sobre el degradado de los contactos, con un
 * distintivo de grupo abajo a la derecha) y de cada participante dentro del hilo (iniciales con el
 * color de su nombre, estable por participante: como WhatsApp).
 */

const TONES = [
  'contact-tone-1',
  'contact-tone-2',
  'contact-tone-3',
  'contact-tone-4',
  'contact-tone-5',
]

/** Índice estable (0–7) para el color de un participante o grupo. */
export function toneIndex(key: string, n = 8): number {
  let h = 0
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % n
}

/** Color del NOMBRE del autor en la burbuja (contraste AA en claro y oscuro). */
export const AUTHOR_TEXT = [
  'text-[oklch(0.5_0.13_160)] dark:text-[oklch(0.78_0.12_160)]',
  'text-[oklch(0.52_0.14_45)] dark:text-[oklch(0.8_0.12_60)]',
  'text-[oklch(0.5_0.16_265)] dark:text-[oklch(0.78_0.11_265)]',
  'text-[oklch(0.5_0.17_340)] dark:text-[oklch(0.8_0.12_340)]',
  'text-[oklch(0.5_0.12_210)] dark:text-[oklch(0.8_0.1_210)]',
  'text-[oklch(0.5_0.14_300)] dark:text-[oklch(0.8_0.11_300)]',
  'text-[oklch(0.5_0.13_120)] dark:text-[oklch(0.8_0.13_120)]',
  'text-[oklch(0.52_0.15_25)] dark:text-[oklch(0.8_0.11_25)]',
] as const

export const authorTextClass = (key: string) => AUTHOR_TEXT[toneIndex(key)] ?? AUTHOR_TEXT[0]

export const groupTitle = (name: string | null | undefined) => name?.trim() || 'Grupo de WhatsApp'

export function GroupAvatar({
  id,
  name,
  size = 'md',
}: {
  id: string
  name: string | null
  size?: 'md' | 'sm'
}) {
  const text = contactInitials({ name })
  return (
    <span className={cn('relative block shrink-0', size === 'md' ? 'size-10' : 'size-9')}>
      <span
        aria-hidden="true"
        className={cn(
          'flex size-full items-center justify-center rounded-full font-semibold text-sm text-white shadow-xs',
          TONES[toneIndex(id, TONES.length)],
        )}
      >
        {text || <UsersRound className="size-5" />}
      </span>
      <span
        title="Grupo de WhatsApp"
        className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-card ring-2 ring-card"
      >
        <span className="flex size-full items-center justify-center rounded-full bg-[#25D366] text-white">
          <UsersRound className="size-2.5" aria-hidden="true" />
        </span>
      </span>
    </span>
  )
}

/** Iniciales del participante (sin foto: la foto de un participante no se guarda). */
export function ParticipantAvatar({
  name,
  phone,
  colorKey,
  className,
}: {
  name: string | null
  phone: string | null
  colorKey: string
  className?: string
}) {
  const text = contactInitials({ name, phone })
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-7 shrink-0 select-none items-center justify-center rounded-full font-semibold text-[0.6875rem] text-white',
        TONES[toneIndex(colorKey, TONES.length)],
        className,
      )}
    >
      {text || <UsersRound className="size-3.5" />}
    </span>
  )
}
