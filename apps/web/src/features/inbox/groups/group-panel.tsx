import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, ChevronRight, UsersRound, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { formatPhone } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { listTime } from '../labels'
import { groupDetailQuery } from './api'
import { GroupAvatar, groupTitle, ParticipantAvatar } from './group-avatar'

/*
 * «Info. del grupo» (en lugar del panel del lead: un grupo no es un cliente): nombre, desde
 * cuándo se guarda en la Bandeja, enlace al copiloto (solo administradores, si es su grupo) y los
 * participantes CONOCIDOS (quienes han escrito): nombre, si es del equipo, celular (enmascarado
 * para quien ve los contactos así) y su último mensaje.
 */

const sinceFmt = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 border-t px-5 py-4">
      {title && <h3 className="font-medium text-muted-foreground text-xs">{title}</h3>}
      {children}
    </section>
  )
}

export default function GroupPanel({
  conversationId,
  onClose,
  mobile = false,
}: {
  conversationId: string
  onClose: () => void
  mobile?: boolean
}) {
  const q = useQuery(groupDetailQuery(conversationId))
  const d = q.data
  const title = groupTitle(d?.item.group.name)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-group-panel>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={mobile ? 'Volver al chat' : 'Cerrar la información del grupo'}
        >
          {mobile ? <ArrowLeft /> : <X />}
        </Button>
        <h2 className="font-display font-semibold">Info. del grupo</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
        {q.isPending ? (
          <div className="grid justify-items-center gap-3 px-5 py-6" aria-hidden="true">
            <Skeleton className="size-20 rounded-full" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-28" />
          </div>
        ) : q.isError ? (
          <div className="p-4">
            <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
          </div>
        ) : d ? (
          <>
            <div className="grid justify-items-center gap-2 px-5 pt-6 pb-5 text-center">
              <span className="scale-[1.75] py-4">
                <GroupAvatar id={d.item.group.id} name={d.item.group.name} />
              </span>
              <p className="font-display font-semibold text-lg leading-tight">{title}</p>
              <p className="text-muted-foreground text-sm">
                Grupo de WhatsApp · en la Bandeja desde el {sinceFmt.format(new Date(d.since))}
              </p>
            </div>
            {d.copilotChat && (
              <Section>
                <Link
                  to="/bandeja"
                  search={{ v: 'copilot', cp: d.copilotChat }}
                  className="flex items-center gap-3 rounded-lg border border-gold/40 bg-gold/10 px-3 py-2.5 text-sm outline-none transition-colors hover:bg-gold/16 focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-gold/14"
                >
                  <EmployeeIaIcon
                    className="size-4 shrink-0 text-gold-foreground dark:text-gold"
                    aria-hidden="true"
                  />
                  <span className="grid min-w-0 flex-1">
                    <span className="font-medium">Grupo del copiloto</span>
                    <span className="text-muted-foreground text-xs">
                      Ver los pedidos, respuestas y la traza de la IA
                    </span>
                  </span>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Link>
              </Section>
            )}
            <Section title={`Participantes conocidos (${d.participants.length})`}>
              {d.participants.length === 0 ? (
                <p className="flex items-center gap-2 text-muted-foreground text-sm">
                  <UsersRound className="size-4" aria-hidden="true" />
                  Aún nadie ha escrito desde que el grupo está en la Bandeja.
                </p>
              ) : (
                <ul className="-mx-2 grid gap-0.5">
                  {d.participants.map((p) => (
                    <li key={p.key} className="flex items-center gap-3 rounded-lg px-2 py-2">
                      <ParticipantAvatar
                        name={p.name}
                        phone={p.phone}
                        colorKey={p.key}
                        className="size-9 text-xs"
                      />
                      <span className="grid min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-sm">
                            {p.name ?? (p.phone ? formatPhone(p.phone) : 'Participante')}
                          </span>
                          {p.team && (
                            <span className="shrink-0 rounded bg-primary/10 px-1 font-medium text-[0.625rem] text-primary dark:bg-primary/20">
                              Equipo
                            </span>
                          )}
                        </span>
                        {p.name && p.phone && (
                          <span className="truncate text-muted-foreground text-xs tabular-nums">
                            {formatPhone(p.phone)}
                          </span>
                        )}
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {p.messages === 1 ? '1 mensaje' : `${p.messages} mensajes`} · último:{' '}
                          {listTime(p.lastAt).toLowerCase()}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-muted-foreground text-xs">
                Solo aparecen quienes han escrito. Un grupo no es un cliente: no crea leads ni lo
                atiende el Empleado IA.
              </p>
            </Section>
          </>
        ) : null}
      </div>
    </div>
  )
}
