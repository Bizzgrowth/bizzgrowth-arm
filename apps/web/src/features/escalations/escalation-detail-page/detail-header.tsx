import type { EscalationDetail, EscalationPriority, User } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Hand,
  Lock,
  RotateCcw,
  UserRoundCog,
} from 'lucide-react'
import { m } from 'motion/react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { formatDateTime, formatRelative } from '@/components/shared/formatters'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ESCALATION_PRIORITY_LABELS, escalationReasonLabel } from '@/lib/labels'
import { initials } from '@/lib/utils'
import { slideUp, staggerContainer } from '@/motion/presets'
import type { useEscalationActions } from '../api'
import { PriorityBadge, StatusBadge } from '../components/escalation-badges'

export type DialogKind = 'resolve' | 'close' | 'reopen' | null

/** Encabezado del detalle: ticket, estado, motivo y acciones (tomar, reasignar, resolver…). */
export function DetailHeader({
  escalation: e,
  canManage,
  canReassign,
  canResolve,
  me,
  actions,
  teamMembers,
  teamPending,
  assignedName,
  setDialog,
}: {
  escalation: EscalationDetail
  canManage: boolean
  canReassign: boolean
  canResolve: boolean
  me: string
  actions: ReturnType<typeof useEscalationActions>
  teamMembers: User[] | undefined
  teamPending: boolean
  assignedName: string | null
  setDialog: (d: DialogKind) => void
}) {
  return (
    <m.header
      variants={staggerContainer(0.05)}
      initial="hidden"
      animate="visible"
      className="grid gap-4"
    >
      <m.div variants={slideUp}>
        <Button variant="ghost" size="sm" asChild className="-ml-2 w-fit">
          <Link to="/escalations" search={{ status: e.status }}>
            <ArrowLeft />
            Escalaciones
          </Link>
        </Button>
      </m.div>
      <m.div
        variants={slideUp}
        className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between"
      >
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold text-muted-foreground text-sm">
              {e.ticketNumber ?? 'ESC'}
            </span>
            <StatusBadge status={e.status} />
            <PriorityBadge priority={e.priority} />
            {e.origin === 'automatic' && (
              <Badge variant="outline">
                <EmployeeIaIcon />
                Creada por el Empleado IA
              </Badge>
            )}
          </div>
          <h1 className="font-bold text-2xl tracking-tight sm:text-3xl">
            {escalationReasonLabel(e.reason)}
          </h1>
          <p className="text-muted-foreground text-sm">
            Abierta {formatRelative(e.createdAt)} · {formatDateTime(e.createdAt)}
            {assignedName ? ` · A cargo de ${assignedName}` : ''}
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {e.status !== 'closed' && (
              <PriorityMenu
                value={e.priority}
                onChange={(p) => actions.setPriority.mutate(p)}
                disabled={actions.setPriority.isPending}
              />
            )}
            {canReassign && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <UserRoundCog />
                    {e.status === 'open' ? 'Asignar a…' : 'Reasignar'}
                    <ChevronDown className="opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>Equipo</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {(teamMembers ?? []).map((u) => (
                    <DropdownMenuItem
                      key={u.id}
                      disabled={u.id === e.assignedTo}
                      onSelect={() =>
                        actions.assign.mutate({ userId: u.id, optimisticUserId: u.id })
                      }
                    >
                      <Avatar className="size-6">
                        {u.avatarUrl && <AvatarImage src={u.avatarUrl} alt="" />}
                        <AvatarFallback className="text-[0.625rem]">
                          {initials(u.fullName)}
                        </AvatarFallback>
                      </Avatar>
                      <span className="truncate">{u.fullName}</span>
                    </DropdownMenuItem>
                  ))}
                  {teamPending && <DropdownMenuItem disabled>Cargando equipo…</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {e.status === 'open' && (
              <Button
                onClick={() => actions.assign.mutate({ optimisticUserId: me })}
                loading={actions.assign.isPending}
              >
                <Hand />
                Tomar escalación
              </Button>
            )}
            {canResolve && (
              <Button
                variant={e.status === 'open' ? 'outline' : 'default'}
                onClick={() => setDialog('resolve')}
              >
                <CheckCircle2 />
                Marcar como resuelta
              </Button>
            )}
            {e.status === 'resolved' && (
              <Button onClick={() => setDialog('close')}>
                <Lock />
                Cerrar
              </Button>
            )}
            {(e.status === 'resolved' || e.status === 'closed') && (
              <Button variant="outline" onClick={() => setDialog('reopen')}>
                <RotateCcw />
                Reabrir
              </Button>
            )}
          </div>
        )}
      </m.div>
    </m.header>
  )
}

function PriorityMenu({
  value,
  onChange,
  disabled,
}: {
  value: EscalationPriority
  onChange: (p: EscalationPriority) => void
  disabled: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          Prioridad: {ESCALATION_PRIORITY_LABELS[value]}
          <span className="sr-only"> (cambiar)</span>
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(v) => v !== value && onChange(v as EscalationPriority)}
        >
          {(['normal', 'high', 'critical'] as const).map((p) => (
            <DropdownMenuRadioItem key={p} value={p}>
              {ESCALATION_PRIORITY_LABELS[p]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
