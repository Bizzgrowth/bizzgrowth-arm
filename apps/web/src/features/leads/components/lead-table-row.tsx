import type { LeadListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Siren } from 'lucide-react'
import { m } from 'motion/react'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { EmployeeIaIcon, EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { TableCell } from '@/components/ui/table'
import { formatRelative } from '@/features/properties/format'
import { leadContactLine, leadDisplayName, SOURCE_LABEL, SOURCE_VARIANT } from '../labels'
import { useLeadActions } from '../use-lead-actions'
import { HandledByChip } from './handled-by-chip'
import { BOT_TAG, LeadAdvisor, LeadScore } from './lead-card'
import { LeadReviewBadges } from './lead-review-badges'
import { LeadStatusMenu } from './lead-status-menu'
import { OverPlanBadge } from './over-plan-badge'

/*
 * Fila del listado de leads: con su «⋯» visible al final y el mismo menú por clic derecho,
 * pulsación larga o tecla de menú (`useLeadActions`, una sola lista de entradas).
 */
export function LeadTableRow({ lead, canWrite }: { lead: LeadListItem; canWrite: boolean }) {
  const { entries, dialog } = useLeadActions(lead)
  return (
    <>
      <ActionContextMenu entries={entries}>
        <m.tr
          layout="position"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          className="relative border-b transition-colors duration-150 hover:bg-muted/50"
        >
          {/* En móvil el nombre y sus insignias se parten en líneas (la foto no ensancha la tabla). */}
          <TableCell className="max-sm:whitespace-normal max-sm:pr-1 max-sm:pl-2">
            <Link
              to="/leads/$id"
              params={{ id: lead.id }}
              className="flex items-center gap-3 outline-none max-sm:gap-2 after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/40"
            >
              {/* Foto guardada del contacto (o iniciales) con su canal. */}
              <ContactAvatar contact={lead} size="sm" />
              <span className="grid min-w-0 gap-0.5">
                <span className="flex items-center gap-1.5 font-medium max-sm:flex-wrap">
                  {leadDisplayName(lead)}
                  {lead.hasCriticalEscalation && (
                    <Siren className="size-3.5 text-destructive" aria-label="Urgente" />
                  )}
                  {lead.botPaused && (
                    <EmployeeIaPausedIcon
                      className="size-3.5 text-warning"
                      aria-label="Empleado IA en pausa"
                    />
                  )}
                  {lead.overPlan && <OverPlanBadge compact />}
                  <LeadReviewBadges lead={lead} compact />
                </span>
                <span className="flex min-h-5 min-w-0 items-center gap-1.5 text-muted-foreground text-xs tabular-nums max-sm:flex-wrap">
                  <span className="shrink-0">{leadContactLine(lead)}</span>
                  {/* En móvil el puntaje va aquí (la columna se oculta: sin scroll lateral). */}
                  <LeadScore score={lead.score} className="shrink-0 sm:hidden" />
                  {/* Quién atiende, en la línea de contacto (la fila no crece; en móvil
              solo en tarjetas y detalle: la columna de estado no cabría). */}
                  {lead.handledBy ? (
                    <HandledByChip
                      handledBy={lead.handledBy}
                      className="h-5 min-w-0 shrink px-1.5 max-sm:hidden"
                    />
                  ) : (
                    lead.tags.includes(BOT_TAG) && (
                      <Badge variant="soft" className="h-5 px-1.5 max-sm:hidden">
                        <EmployeeIaIcon />
                        Empleado IA
                      </Badge>
                    )
                  )}
                </span>
              </span>
            </Link>
          </TableCell>
          <TableCell className="max-sm:px-1">
            <LeadStatusMenu lead={lead} canWrite={canWrite} className="max-sm:px-2" />
          </TableCell>
          <TableCell className="hidden md:table-cell">
            <Badge variant={SOURCE_VARIANT[lead.source]}>{SOURCE_LABEL[lead.source]}</Badge>
          </TableCell>
          <TableCell className="hidden sm:table-cell">
            <LeadScore score={lead.score} />
          </TableCell>
          <TableCell className="hidden max-w-48 text-muted-foreground lg:table-cell">
            <LeadAdvisor user={lead.assignedUser} withName />
          </TableCell>
          <TableCell className="hidden text-muted-foreground sm:table-cell">
            {formatRelative(lead.lastContactAt ?? lead.createdAt)}
          </TableCell>
          <TableCell className="w-8 px-0 text-center sm:w-10 sm:px-3 sm:pl-0">
            <RowActionsMenu entries={entries} label={`Acciones de ${leadDisplayName(lead)}`} />
          </TableCell>
        </m.tr>
      </ActionContextMenu>
      {dialog}
    </>
  )
}
