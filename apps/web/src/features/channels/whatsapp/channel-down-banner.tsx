import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { WifiOff } from 'lucide-react'
import { formatDateTime } from '@/components/shared/formatters'
import { usePermissions } from '@/features/auth/use-permissions'
import { CHANNEL_LABEL } from '../channel-icon'
import { messagingChannelsQuery } from '../meta-channels/api'
import { numbersQuery } from './api'

/**
 * Aviso del panel: una vía de WhatsApp se CAYÓ (estaba conectada y se desconectó sola) y
 * la vigilancia ya avisó al equipo (`route.downSince`). Lo ve todo el que ve los números
 * (`whatsapp:read`): mientras siga así no entran ni salen mensajes y el Empleado IA no responde por
 * esa línea. Solo quien puede arreglarlo (`whatsapp:manage`) ve el enlace para reconectar. Se
 * consulta cada minuto (y al volver a la pestaña) y desaparece al reconectar. NO usa la conexión
 * en vivo: abriría el canal de eventos en TODAS las páginas, también a quien no ve citas ni chats
 * (las pruebas de permisos exigen que no haya conexión en vivo sin esos permisos), y la vigilancia
 * del servidor ya espera 3 min antes de avisar.
 */

const REFRESH_MS = 60_000

export function ChannelDownBanner() {
  const { can } = usePermissions()
  const allowed = can('whatsapp:read')
  const list = useQuery({ ...numbersQuery(false), enabled: allowed, refetchInterval: REFRESH_MS })
  // Instagram y Messenger (`/v1/channels`, mismo permiso): la vigilancia los marca igual.
  const meta = useQuery({
    ...messagingChannelsQuery,
    enabled: allowed,
    refetchInterval: REFRESH_MS,
  })
  if (!allowed) return null
  const down = [
    ...(list.data?.items ?? []).flatMap((n) =>
      n.routes
        .filter((r) => r.downSince)
        .map((r) => ({
          name: `WhatsApp ${n.phoneE164 ? `${n.name} (${n.phoneE164})` : n.name}`,
          since: r.downSince as string,
        })),
    ),
    ...(meta.data?.items ?? [])
      .filter((c) => c.channelType !== 'whatsapp' && c.downSince)
      .map((c) => ({
        name: `${CHANNEL_LABEL[c.channelType]}${c.accountHandle ? ` (${c.accountHandle})` : ''}`,
        since: c.downSince as string,
      })),
  ]
  const first = down[0]
  if (!first) return null
  const more = down.length > 1 ? ` y ${down.length - 1} más` : ''
  return (
    <div
      role="alert"
      className="border-destructive/40 border-b bg-destructive/10 px-4 py-2.5 text-sm sm:px-6"
      data-channel-down-banner
    >
      <div className="mx-auto flex max-w-7xl items-start gap-2.5 lg:px-2">
        <WifiOff className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
        <p className="min-w-0">
          <span className="font-semibold">
            {first.name}
            {more} se desconectó
          </span>{' '}
          (desde {formatDateTime(first.since)}). Mientras siga así no entran ni salen mensajes por
          ese canal y el Empleado IA no puede responder.{' '}
          {can('whatsapp:manage') ? (
            <Link
              to="/conectores"
              search={{ tab: 'channels' }}
              className="whitespace-nowrap font-medium underline underline-offset-2"
            >
              Reconectar
            </Link>
          ) : (
            'Avísale a un administrador para reconectarla.'
          )}
        </p>
      </div>
    </div>
  )
}
