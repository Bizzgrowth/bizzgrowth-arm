import {
  MESSAGING_CAPABILITIES,
  type Message,
  type providerAllows,
  withinWindow,
} from '@inmobiliaria/contracts'
import {
  ArchiveRestore,
  CheckSquare,
  Copy,
  Download,
  EyeOff,
  Forward,
  History,
  Info,
  Pencil,
  Reply,
  RotateCcw,
  Star,
  StarOff,
  TextSelect,
  Trash2,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from '@/lib/toast'
import { featureOf, useThreadActions } from './context'
import { useMessageActions } from './use-message-actions'

/*
 * Lo que se puede hacer con UN mensaje, una sola fuente para el menú del chevrón,
 * el clic derecho, la pulsación larga y el teclado: Responder, Reaccionar, Copiar (y copiar la
 * selección), Reenviar, Destacar, Info del mensaje, Editar, Historial, Descargar, Reintentar,
 * Restaurar, Seleccionar y Eliminar para mí / para todos. Lo que la VÍA no permite (Meta no
 * edita ni elimina para todos) o ya no se puede (plazo, autor, Configuración › Bandeja) sale
 * deshabilitado con el motivo. Los permisos los vuelve a validar la API.
 */

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const

export interface Gate {
  ok: boolean
  reason?: string
}
export const allow: Gate = { ok: true }
const deny = (reason: string): Gate => ({ ok: false, reason })
const pick = (...gates: Gate[]) => gates.find((g) => !g.ok) ?? allow

export function useMessageGates(msg: Message) {
  const ctx = useThreadActions()
  const now = new Date()
  const provider = ctx?.provider ?? null
  const feature = (f: Parameters<typeof providerAllows>[1]): Gate => {
    const v = featureOf(ctx, f)
    return v === true ? allow : deny(v)
  }
  const sent = !!msg.whatsappMessageId
  const ours = msg.role === 'assistant'
  const mine = !!ctx?.userId && msg.senderUserId === ctx.userId
  const caps = provider ? MESSAGING_CAPABILITIES[provider] : null
  const write = ctx?.canWrite ? allow : deny('Tu rol solo puede leer')
  const deleted = !!msg.deletedAt
  const needSent = sent ? allow : deny('Aún no hay confirmación del canal')
  const settings = ctx?.settings
  const policy = (p: 'admins' | 'author_and_admins' | 'team' | undefined, author: boolean) =>
    ctx?.isAdmin || p === 'team' || (p === 'author_and_admins' && author)
  return {
    react: pick(write, feature('react'), needSent, deleted ? deny('Mensaje eliminado') : allow),
    reply: pick(write, feature('reply'), deleted ? deny('Mensaje eliminado') : allow),
    forward: pick(write, feature('forward'), deleted ? deny('Mensaje eliminado') : allow),
    edit: pick(
      write,
      ours && (mine || ctx?.isAdmin) && (msg.kind ?? 'text') === 'text'
        ? allow
        : deny('Solo puedes editar tus propios mensajes de texto'),
      feature('edit'),
      needSent,
      withinWindow(caps?.editWindowMinutes ?? null, msg.createdAt, now)
        ? allow
        : deny(
            `WhatsApp solo deja editar ${caps?.editWindowMinutes ?? 15} minutos después de enviar`,
          ),
      deleted ? deny('Mensaje eliminado') : allow,
    ),
    deleteForEveryone: pick(
      write,
      ours ? allow : deny('Solo se eliminan para todos los mensajes del equipo'),
      policy(settings?.delete_for_everyone, mine)
        ? allow
        : deny(
            'La inmobiliaria solo permite que el autor o un administrador lo elimine para todos',
          ),
      feature('deleteForEveryone'),
      needSent,
      withinWindow(caps?.deleteWindowMinutes ?? null, msg.createdAt, now)
        ? allow
        : deny('Pasó el tiempo que WhatsApp permite para eliminar para todos'),
      deleted ? deny('Ya está eliminado') : allow,
    ),
    deleteForMe: pick(
      write,
      policy(settings?.hide_for_me, mine)
        ? allow
        : deny('Configuración › Bandeja no te permite ocultar este mensaje'),
      msg.hiddenAt ? deny('Ya está oculto') : allow,
    ),
    retry:
      ours && msg.senderUserId && msg.deliveryStatus === 'failed' && !deleted ? write : deny(''),
    restore: ctx?.canModerate && msg.hiddenAt ? allow : deny(''),
    history: (msg.revisions?.length ?? 0) > 0 ? allow : deny(''),
    copy: msg.contentWithheld || !(msg.media?.caption ?? msg.content) ? deny('') : allow,
  }
}

export interface MenuEntry {
  key: string
  icon: ReactNode
  label: string
  gate: Gate
  onSelect: () => void
  destructive?: boolean
  /** Línea separadora antes de esta opción. */
  divider?: boolean
}

const copyText = (text: string, done = 'Mensaje copiado') =>
  navigator.clipboard?.writeText(text).then(
    () => toast.success(done),
    () => toast.error('No se pudo copiar'),
  )

/** Opciones del menú en el orden de WhatsApp (las que no aplican no aparecen). */
export function useMenuEntries(msg: Message, selectedText = ''): MenuEntry[] {
  const ctx = useThreadActions()
  const actions = useMessageActions(msg.conversationId)
  const g = useMessageGates(msg)
  if (!ctx) return []
  const entries: (MenuEntry | false)[] = [
    {
      key: 'reply',
      icon: <Reply />,
      label: 'Responder',
      gate: g.reply,
      onSelect: () => ctx.onReply(msg),
    },
    !!selectedText && {
      key: 'copy-selection',
      icon: <TextSelect />,
      label: 'Copiar selección',
      gate: allow,
      onSelect: () => void copyText(selectedText, 'Selección copiada'),
    },
    g.copy.ok && {
      key: 'copy',
      icon: <Copy />,
      label: 'Copiar',
      gate: allow,
      // Texto tal cual: conserva el formato de WhatsApp (*negrilla*, _cursiva_, ~tachado~).
      onSelect: () => void copyText(msg.media?.caption ?? msg.content),
    },
    {
      key: 'forward',
      icon: <Forward />,
      label: 'Reenviar',
      gate: g.forward,
      onSelect: () => ctx.onForward(msg),
    },
    {
      key: 'star',
      icon: msg.starred ? <StarOff /> : <Star />,
      label: msg.starred ? 'Quitar de destacados' : 'Destacar',
      gate: allow,
      onSelect: () => actions.star.mutate({ id: msg.id, starred: !msg.starred }),
    },
    {
      key: 'info',
      icon: <Info />,
      label: 'Info del mensaje',
      gate: allow,
      onSelect: () => ctx.openDialog({ kind: 'info', msg }),
    },
    {
      key: 'edit',
      icon: <Pencil />,
      label: 'Editar',
      gate: g.edit,
      onSelect: () => ctx.onEdit(msg),
    },
    g.history.ok && {
      key: 'history',
      icon: <History />,
      label: 'Ver historial',
      gate: allow,
      onSelect: () => ctx.openDialog({ kind: 'history', msg }),
    },
    !!msg.media &&
      !msg.contentWithheld && {
        key: 'download',
        icon: <Download />,
        label: 'Descargar',
        gate: allow,
        onSelect: () => {
          const a = document.createElement('a')
          a.href = msg.media?.url ?? ''
          a.download = msg.media?.name ?? ''
          a.click()
        },
      },
    g.retry.ok && {
      key: 'retry',
      icon: <RotateCcw />,
      label: 'Reintentar envío',
      gate: allow,
      onSelect: () => actions.retry.mutate(msg.id),
    },
    g.restore.ok && {
      key: 'restore',
      icon: <ArchiveRestore />,
      label: 'Restaurar en el hilo',
      gate: allow,
      onSelect: () => actions.restore.mutate(msg.id),
    },
    {
      key: 'select',
      icon: <CheckSquare />,
      label: ctx.selection.ids.has(msg.id) ? 'Quitar de la selección' : 'Seleccionar',
      gate: allow,
      onSelect: () => ctx.selection.toggle(msg),
    },
    {
      key: 'delete-me',
      icon: <EyeOff />,
      label: 'Eliminar para mí',
      gate: g.deleteForMe,
      destructive: true,
      divider: true,
      onSelect: () => ctx.openDialog({ kind: 'delete', msg, scope: 'me' }),
    },
    msg.role === 'assistant' && {
      key: 'delete-everyone',
      icon: <Trash2 />,
      label: 'Eliminar para todos',
      gate: g.deleteForEveryone,
      destructive: true,
      onSelect: () => ctx.openDialog({ kind: 'delete', msg, scope: 'everyone' }),
    },
  ]
  return entries.filter((e): e is MenuEntry => !!e)
}
