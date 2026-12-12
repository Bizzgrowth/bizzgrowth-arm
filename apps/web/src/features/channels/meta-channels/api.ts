import { messagingChannelSchema } from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'
import { settingsKeys } from '@/features/settings/keys'
import { api } from '@/lib/api-client'

/** Canales de mensajería del tenant (`/v1/channels`, `whatsapp:read`): Instagram y Messenger. */
const channelsListSchema = z.object({ items: z.array(messagingChannelSchema) })

export const messagingChannelsQuery = queryOptions({
  queryKey: [...settingsKeys.whatsapp.all, 'messaging-channels'] as const,
  queryFn: ({ signal }) => api.get('/v1/channels', { schema: channelsListSchema, signal }),
})
