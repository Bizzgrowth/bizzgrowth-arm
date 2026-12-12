import { useQuery } from '@tanstack/react-query'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { messagingChannelsQuery } from './api'
import { MetaChannelCard } from './meta-channel-card'

/*
 * Conectores › Canales: Instagram Direct y Facebook Messenger (`/v1/channels`). Un canal por
 * tipo en la UI (la API admite varios). Conectar = credenciales de Meta (se verifican contra el
 * Graph API y se suscribe la cuenta a la app); "Probar" = verificación sin enviar mensajes;
 * Desconectar / Eliminar. El token de verificación del webhook se muestra UNA vez.
 */

export function MetaChannelsSection({ canManage }: { canManage: boolean }) {
  const query = useQuery(messagingChannelsQuery)
  if (query.isPending) return <TabSkeleton rows={2} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const items = query.data.items
  return (
    <SettingsSection
      title="Instagram y Messenger"
      description="Los clientes que escriben por Instagram o Messenger reciben la misma atención que en WhatsApp: el Empleado IA, las citas y los avisos al asesor. Cada canal es una conversación aparte."
      readOnly={!canManage}
    >
      <ul
        className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2"
        aria-label="Canales de Meta"
      >
        {(['instagram', 'messenger'] as const).map((type) => (
          <MetaChannelCard
            key={type}
            type={type}
            channel={items.find((c) => c.channelType === type) ?? null}
            canManage={canManage}
          />
        ))}
      </ul>
    </SettingsSection>
  )
}
