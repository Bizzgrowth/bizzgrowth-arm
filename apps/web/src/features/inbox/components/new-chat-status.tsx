import type { NewChatCheck } from '@inmobiliaria/contracts'
import {
  Ban,
  CircleAlert,
  CircleCheck,
  Info,
  Loader2,
  type LucideIcon,
  MessageSquareWarning,
  PhoneOff,
  PlugZap,
} from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Estado de la comprobación del número en el diálogo "Nuevo chat": comprobando, tiene
 * WhatsApp, no tiene (no se crea nada), ya hay chat, bloqueado o excluido, sin línea, Meta (no se
 * puede comprobar antes: plantilla) o el proveedor no respondió.
 */

type Tone = 'ok' | 'warn' | 'bad' | 'info'

const TONE: Record<Tone, string> = {
  ok: 'border-success/30 bg-success/8 text-success',
  warn: 'border-warning/40 bg-warning/10 text-warning-foreground dark:text-warning',
  bad: 'border-destructive/30 bg-destructive/8 text-destructive',
  info: 'border-border bg-muted/40 text-foreground',
}

function copyFor(c: NewChatCheck): { tone: Tone; icon: LucideIcon; title: string; text: string } {
  switch (c.status) {
    case 'ready':
      return {
        tone: 'ok',
        icon: CircleCheck,
        title: 'Tiene WhatsApp',
        text: c.existing
          ? 'Ya está en el CRM: el chat se suma a su ficha (no se duplica). El Empleado IA quedará apagado en este chat.'
          : 'Al enviar se crea el chat a tu nombre con el Empleado IA apagado. Se registrará como lead cuando responda.',
      }
    case 'unverifiable':
      return {
        tone: 'info',
        icon: Info,
        title: 'La API de Meta no deja comprobarlo antes',
        text: 'Se envía la plantilla aprobada; si WhatsApp responde que el número no existe, no se crea nada. Después solo podrás escribir cuando el cliente responda.',
      }
    case 'no_whatsapp':
      return {
        tone: 'bad',
        icon: PhoneOff,
        title: 'Este número no tiene WhatsApp',
        text: 'Revisa el número y el indicativo. No se creó ningún chat.',
      }
    case 'existing':
      return {
        tone: 'info',
        icon: MessageSquareWarning,
        title: 'Ya tienes un chat con este número',
        text: 'Ábrelo para seguir la conversación (no se crea otro).',
      }
    case 'blocked':
      return {
        tone: 'bad',
        icon: Ban,
        title: 'Contacto bloqueado',
        text: 'Desbloquéalo desde la bandeja (filtro Bloqueados) para escribirle.',
      }
    case 'excluded':
      return {
        tone: 'bad',
        icon: Ban,
        title: 'Pidió no ser contactado',
        text: 'Está en Contactos excluidos (no me escriban o revocó su autorización): no se le puede escribir.',
      }
    case 'no_line':
      return {
        tone: 'warn',
        icon: PlugZap,
        title: 'No hay una línea de WhatsApp conectada',
        text: 'Conecta un número en Conectores › Canales para iniciar chats.',
      }
    default:
      return {
        tone: 'warn',
        icon: CircleAlert,
        title: 'WhatsApp no respondió',
        text: 'No pudimos comprobar el número. Intenta de nuevo en un momento.',
      }
  }
}

export function NewChatStatusNote({
  check,
  checking,
  error,
}: {
  check: NewChatCheck | undefined
  checking: boolean
  error: boolean
}) {
  if (checking) {
    return (
      <p
        className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-muted-foreground text-sm"
        role="status"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Comprobando que tenga
        WhatsApp…
      </p>
    )
  }
  if (error) {
    return (
      <p className={cn('rounded-lg border px-3 py-2.5 text-sm', TONE.warn)} role="status">
        No se pudo comprobar el número. Revisa que esté completo e intenta de nuevo.
      </p>
    )
  }
  if (!check) return null
  const c = copyFor(check)
  const Icon = c.icon
  return (
    <div
      role="status"
      data-check-status={check.status}
      className={cn('flex gap-2.5 rounded-lg border px-3 py-2.5 text-sm', TONE[c.tone])}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p>
        <span className="font-medium">{c.title}.</span>{' '}
        <span className="text-foreground/80">{c.text}</span>
      </p>
    </div>
  )
}
