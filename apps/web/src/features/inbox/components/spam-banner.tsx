import type { InboxItem, SpamCategory } from '@inmobiliaria/contracts'
import { Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useNotSpam } from '../mutations'

/*
 * El Empleado IA dejó de atender este chat por SPAM (promoción, estafa, phishing, cadena,
 * mensaje masivo…). Se dice por qué y quién lo decidió, y «No es spam» lo reactiva (la API exige
 * `conversations:write`, como aquí: solo quien puede escribir ve el botón).
 */

export const SPAM_CATEGORY_LABEL: Record<SpamCategory, string> = {
  promotion: 'Publicidad de servicios',
  scam: 'Posible estafa',
  phishing: 'Intento de robo de datos',
  chain: 'Cadena',
  job_offer: 'Oferta de empleo falsa',
  broadcast: 'Mensaje masivo',
  company_bot: 'Bot o vendedor de otra empresa',
  survey: 'Encuesta automática',
  other: 'Spam',
}

const dateFmt = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
})

export function SpamBanner({ item, canWrite }: { item: InboxItem; canWrite: boolean }) {
  const notSpam = useNotSpam()
  const spam = item.spam
  if (!spam) return null
  const at = Date.parse(spam.at)
  const who = spam.source === 'agent' ? 'Lo decidió el Empleado IA' : 'Lo detectó el filtro de spam'
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted/60 px-4 py-2.5 text-xs dark:bg-muted/40"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground shadow-xs ring-1 ring-border">
        <ShieldAlert className="size-4" aria-hidden="true" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-medium text-foreground text-sm">
          Marcado como spam · {SPAM_CATEGORY_LABEL[spam.category]}
        </span>
        {spam.detail && (
          <span className="text-muted-foreground">
            {spam.detail.charAt(0).toUpperCase()}
            {spam.detail.slice(1)}
          </span>
        )}
        <span className="text-muted-foreground/80">
          {[who, at > 0 ? dateFmt.format(at) : null, 'No se le responde ni cuenta como cliente']
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      {canWrite && (
        <Button
          size="sm"
          variant="outline"
          className="h-8 shrink-0 px-3 max-sm:w-full"
          disabled={notSpam.isPending}
          onClick={() => notSpam.mutate({ id: item.conversationId })}
        >
          {notSpam.isPending ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <ShieldCheck className="size-3.5" aria-hidden="true" />
          )}
          No es spam
        </Button>
      )}
    </div>
  )
}
