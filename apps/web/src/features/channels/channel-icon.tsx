import type { ChannelType } from '@inmobiliaria/contracts'
import { MessageCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Icono del canal de atención (WhatsApp, Instagram, Messenger). Glifos simples dibujados aquí
 * (lucide ya no trae iconos de marca): cámara redondeada para Instagram, burbuja con rayo para
 * Messenger y la burbuja de siempre para WhatsApp. Siempre con texto accesible.
 */

export const CHANNEL_LABEL: Record<ChannelType, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

/** Color de marca (texto) y fondo suave de cada canal, legibles en claro y oscuro. */
export const CHANNEL_TONE: Record<ChannelType, string> = {
  whatsapp: 'bg-success/12 text-success',
  instagram:
    'bg-[oklch(0.62_0.21_350/0.12)] text-[oklch(0.55_0.21_350)] dark:text-[oklch(0.75_0.17_350)]',
  messenger:
    'bg-[oklch(0.6_0.19_255/0.12)] text-[oklch(0.52_0.19_255)] dark:text-[oklch(0.75_0.14_255)]',
}

function InstagramGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="0.6" fill="currentColor" />
    </svg>
  )
}

function MessengerGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3C7 3 3 6.6 3 11.2c0 2.5 1.2 4.7 3.1 6.2V21l3-1.7c.9.3 1.9.4 2.9.4 5 0 9-3.6 9-8.2S17 3 12 3Z" />
      <path d="m7.5 13.5 3-3.2 2.2 2.1 3.8-2.4-3 3.2-2.2-2.1Z" />
    </svg>
  )
}

/** Solo el glifo (hereda tamaño y color). */
export function ChannelGlyph({
  channel,
  className,
}: {
  channel: ChannelType | string | null | undefined
  className?: string
}) {
  if (channel === 'instagram') return <InstagramGlyph className={cn('size-4', className)} />
  if (channel === 'messenger') return <MessengerGlyph className={cn('size-4', className)} />
  return <MessageCircle className={cn('size-4', className)} aria-hidden="true" />
}

/**
 * Insignia redonda con el icono del canal y su nombre accesible (`title` + texto oculto).
 * `size`: sm (listas) · md (cabeceras).
 */
export function ChannelIcon({
  channel,
  size = 'sm',
  className,
}: {
  channel: ChannelType | string | null | undefined
  size?: 'sm' | 'md'
  className?: string
}) {
  const type = (
    channel === 'instagram' || channel === 'messenger' ? channel : 'whatsapp'
  ) as ChannelType
  const label = CHANNEL_LABEL[type]
  return (
    <span
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full',
        size === 'sm' ? 'size-6' : 'size-8',
        CHANNEL_TONE[type],
        className,
      )}
    >
      <ChannelGlyph channel={type} className={size === 'sm' ? 'size-3.5' : 'size-4'} />
      <span className="sr-only">{label}</span>
    </span>
  )
}
