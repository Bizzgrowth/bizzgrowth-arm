import type { LeadDetail } from '@inmobiliaria/contracts'
import { BadgeCheck, Flag, MessageSquareQuote, ShieldQuestion, X } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'
import { STATUS_LABEL } from '../labels'
import { type CloseAction, useResolveCloseSuggestion, useVerifyLead } from '../review'

/*
 * Avisos de revisión en el detalle del lead.
 *  - Cierre sugerido por el asistente, con su evidencia (lo que dijo el cliente y cuándo):
 *    "Confirmar como Ganado/Perdido" o "Descartar".
 *  - Cliente sin verificar ("Me interesa" del portal): "Validar cliente".
 * Quien no puede editar leads ve el aviso sin botones.
 */

const dateTime = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

export function LeadReviewPanel({ lead, canWrite }: { lead: LeadDetail; canWrite: boolean }) {
  if (!lead.closeSuggestion && lead.verified) return null
  return (
    <div className="grid gap-3">
      {lead.closeSuggestion && <CloseSuggestionNotice lead={lead} canWrite={canWrite} />}
      {!lead.verified && <UnverifiedNotice lead={lead} canWrite={canWrite} />}
    </div>
  )
}

function Notice({
  tone,
  icon,
  title,
  testId,
  children,
}: {
  tone: 'warning' | 'muted'
  icon: ReactNode
  title: string
  testId: string
  children: ReactNode
}) {
  return (
    <m.section
      variants={slideUp}
      initial="hidden"
      animate="visible"
      role="status"
      aria-label={title}
      data-testid={testId}
      className={cn(
        'flex flex-col gap-3 rounded-2xl border p-4 text-sm sm:flex-row sm:items-start',
        tone === 'warning' ? 'border-warning/45 bg-warning/10' : 'border-dashed bg-muted/40',
      )}
    >
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-xl',
          tone === 'warning'
            ? 'bg-warning/25 text-warning-foreground dark:text-warning'
            : 'bg-muted text-muted-foreground',
        )}
      >
        {icon}
      </span>
      {children}
    </m.section>
  )
}

function CloseSuggestionNotice({ lead, canWrite }: { lead: LeadDetail; canWrite: boolean }) {
  const resolve = useResolveCloseSuggestion()
  const s = lead.closeSuggestion
  if (!s) return null
  const label = STATUS_LABEL[s.suggestedStatus]
  const run = (action: CloseAction) => resolve.mutate({ lead, action })
  const busy = resolve.isPending ? resolve.variables?.action : undefined
  return (
    <Notice
      tone="warning"
      icon={<Flag className="size-4.5" aria-hidden="true" />}
      title="Cierre sugerido por el Empleado IA"
      testId="lead-close-suggestion"
    >
      <div className="grid min-w-0 flex-1 gap-2">
        <p className="font-semibold">
          El Empleado IA sugiere marcarlo como «{label}». El estado no ha cambiado.
        </p>
        {s.reason && <p className="text-pretty text-muted-foreground">Motivo: {s.reason}</p>}
        {s.evidence.text ? (
          <figure className="grid gap-1 rounded-xl border bg-background/70 px-3 py-2">
            <blockquote className="flex gap-2 text-pretty">
              <MessageSquareQuote
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">«{s.evidence.text}»</span>
            </blockquote>
            {s.evidence.at && (
              <figcaption className="text-muted-foreground text-xs">
                Lo escribió el cliente el {dateTime.format(new Date(s.evidence.at))}
              </figcaption>
            )}
          </figure>
        ) : (
          <p className="text-muted-foreground">
            Sin mensaje del cliente que lo respalde: revisa la conversación antes de confirmar.
          </p>
        )}
      </div>
      {canWrite && (
        <div className="flex shrink-0 flex-wrap gap-2 sm:flex-col sm:items-stretch">
          <Button
            size="sm"
            onClick={() => run('confirm')}
            disabled={resolve.isPending}
            aria-busy={busy === 'confirm'}
          >
            <BadgeCheck />
            Confirmar como {label}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => run('dismiss')}
            disabled={resolve.isPending}
            aria-busy={busy === 'dismiss'}
          >
            <X />
            Descartar
          </Button>
        </div>
      )}
    </Notice>
  )
}

function UnverifiedNotice({ lead, canWrite }: { lead: LeadDetail; canWrite: boolean }) {
  const verify = useVerifyLead()
  return (
    <Notice
      tone="muted"
      icon={<ShieldQuestion className="size-4.5" aria-hidden="true" />}
      title="Cliente sin verificar"
      testId="lead-unverified"
    >
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="font-semibold">Cliente sin verificar</p>
        <p className="text-pretty text-muted-foreground">
          Llegó por «Me interesa» del portal y todavía no hay una señal real. No cuenta en las
          métricas hasta que responda por WhatsApp, confirme una cita o lo valides después de hablar
          con él.
        </p>
      </div>
      {canWrite && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 self-start"
          onClick={() => verify.mutate(lead.id)}
          disabled={verify.isPending}
        >
          <BadgeCheck />
          Validar cliente
        </Button>
      )}
    </Notice>
  )
}
