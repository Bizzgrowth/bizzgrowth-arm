import { useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { CONSENT_CHANNEL_LABEL, CONSENT_PURPOSE_LABEL, leadConsentsQuery } from '../consents'

/**
 * Autorizaciones de datos del cliente (Ley 1581): qué aceptó, cuándo, por qué canal, con
 * qué versión del texto y desde qué IP (oculta a solo lectura por la API). Sirve como prueba de
 * la autorización ante el titular o la SIC. Si no hay ninguna, lo dice (la inmobiliaria debe
 * conseguirla por su cuenta).
 */
export function LeadConsentsCard({ leadId }: { leadId: string }) {
  const consents = useQuery(leadConsentsQuery(leadId))
  if (consents.isPending || consents.isError) return null
  const items = consents.data
  return (
    <Card data-testid="lead-consents">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
          Autorización de datos
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Sin autorización registrada en la plataforma. Si este cliente llegó por otro medio,
            consérvala tú (Ley 1581 de 2012).
          </p>
        ) : (
          <ul className="grid gap-3">
            {items.map((c) => (
              <li key={c.id} className="grid gap-0.5 text-sm">
                <p
                  className={cn(
                    'font-medium',
                    c.event === 'revoked' && 'text-destructive',
                    c.event === 'suppressed' && 'text-muted-foreground',
                  )}
                >
                  {CONSENT_PURPOSE_LABEL[c.purpose]}
                </p>
                <p className="text-muted-foreground text-xs">
                  {formatDateTime(c.createdAt)} · {CONSENT_CHANNEL_LABEL[c.channel]}
                  {c.ip ? ` · IP ${c.ip}` : ''}
                </p>
                <p className="text-muted-foreground text-xs">
                  Texto <code className="rounded bg-muted px-1">{c.consentVersion}</code> · huella{' '}
                  <code className="rounded bg-muted px-1" title={c.textSha256}>
                    {c.textSha256.slice(0, 12)}…
                  </code>
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
