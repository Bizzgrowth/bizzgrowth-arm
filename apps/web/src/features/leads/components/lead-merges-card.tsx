import { useQuery } from '@tanstack/react-query'
import { Combine } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CHANNEL_LABEL, CHANNEL_TONE, ChannelIcon } from '@/features/channels/channel-icon'
import { formatDate } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { leadMergesQuery } from '../merge'

/** Canales unidos a este cliente (fusiones manuales). No se muestra si no hay ninguna. */
export function LeadMergesCard({ leadId }: { leadId: string }) {
  const merges = useQuery(leadMergesQuery(leadId))
  const items = merges.data ?? []
  if (items.length === 0) return null
  return (
    <Card data-testid="lead-merges">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Combine className="size-4 text-muted-foreground" aria-hidden="true" />
          Canales unidos
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3">
          {items.map((mg) => (
            <li key={mg.id} className="flex items-start gap-3 text-sm">
              <span
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-full',
                  CHANNEL_TONE[mg.channel],
                )}
              >
                <ChannelIcon channel={mg.channel} className="size-4" />
              </span>
              <div className="grid min-w-0 gap-0.5">
                <p className="truncate font-medium">
                  {mg.channelHandle ?? mg.phone ?? mg.mergedName ?? CHANNEL_LABEL[mg.channel]}
                </p>
                <p className="text-muted-foreground text-xs">
                  {CHANNEL_LABEL[mg.channel]} · unido el {formatDate(mg.mergedAt)}
                  {mg.mergedBy ? ` por ${mg.mergedBy}` : ''}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
