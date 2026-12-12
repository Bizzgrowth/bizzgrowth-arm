import { MessageSquarePlus, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { useMessageSound } from '../use-message-sound'

/*
 * Cabecera de la lista: título, estado del tiempo real, sonido de mensajes nuevos (por
 * usuario) y "Nuevo chat" (solo quien responde chats).
 */

export function InboxListHeader({
  live,
  canWrite,
  onNewChat,
  sound,
}: {
  live: boolean
  canWrite: boolean
  onNewChat: () => void
  sound: ReturnType<typeof useMessageSound>
}) {
  const soundLabel = !sound.enabled
    ? 'Sonido de mensajes nuevos: apagado'
    : sound.locked
      ? 'El navegador bloquea el sonido hasta que hagas clic en la página'
      : 'Sonido de mensajes nuevos: activado'
  return (
    <div className="flex items-center gap-1.5 px-4 pt-3">
      <h1 className="font-display font-semibold text-xl tracking-tight">Bandeja</h1>
      <span
        className="ml-1 inline-flex items-center gap-1.5 text-muted-foreground text-xs"
        title={live ? 'Actualización en tiempo real' : 'Reconectando…'}
      >
        <span
          aria-hidden="true"
          className={cn(
            'size-2 rounded-full',
            live ? 'bg-success shadow-[0_0_0_3px] shadow-success/20' : 'bg-muted-foreground/50',
          )}
        />
        <span className="max-[359px]:sr-only">{live ? 'En vivo' : 'Sin conexión en vivo'}</span>
      </span>
      <span className="ml-auto flex items-center gap-0.5">
        <SimpleTooltip label={soundLabel}>
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            aria-label={soundLabel}
            aria-pressed={sound.enabled}
            onClick={sound.toggle}
          >
            {sound.enabled ? (
              <span className="relative inline-flex">
                <Volume2 className={sound.locked ? 'text-muted-foreground' : 'text-primary'} />
                {sound.locked && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-warning"
                  />
                )}
              </span>
            ) : (
              <VolumeX />
            )}
          </Button>
        </SimpleTooltip>
        {canWrite && (
          <SimpleTooltip label="Nuevo chat">
            <Button
              variant="ghost"
              size="icon"
              className="size-9"
              aria-label="Nuevo chat"
              onClick={onNewChat}
            >
              <MessageSquarePlus />
            </Button>
          </SimpleTooltip>
        )}
      </span>
    </div>
  )
}
