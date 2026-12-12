import { COPILOT_PERSON_LEVEL_LABELS, type CopilotPerson } from '@inmobiliaria/contracts'
import {
  CircleCheck,
  MessageCircleWarning,
  Phone,
  PowerOff,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { cn, contactInitials } from '@/lib/utils'

/*
 * La PERSONA del equipo en la Bandeja › Copiloto (como el contacto en un chat de clientes):
 * su foto (la del usuario del equipo vinculado) sobre sus iniciales, con la insignia del copiloto
 * abajo a la derecha (en los clientes ahí va el canal), y sus datos: celular enmascarado, nivel,
 * usuario del equipo y si su WhatsApp está conectado.
 */

const SIZES = {
  xs: { box: 'size-6', text: 'text-[0.625rem]', badge: 'hidden', icon: 'size-3' },
  sm: { box: 'size-8', text: 'text-xs', badge: 'size-3.5', icon: 'size-4' },
  md: { box: 'size-10', text: 'text-sm', badge: 'size-4', icon: 'size-5' },
} as const

export function PersonAvatar({
  person,
  size = 'md',
  className,
}: {
  person: Pick<CopilotPerson, 'name' | 'phone' | 'user' | 'status'>
  size?: keyof typeof SIZES
  className?: string
}) {
  const s = SIZES[size]
  const src = person.user?.avatarUrl ?? null
  const [failed, setFailed] = useState<string | null>(null)
  const text = contactInitials({ name: person.name, phone: person.phone })
  const off = person.status !== 'authorized'
  return (
    <span className={cn('relative block shrink-0', s.box, className)} aria-hidden="true">
      <span
        className={cn(
          'flex size-full items-center justify-center rounded-full font-semibold',
          s.text,
          off ? 'bg-muted text-muted-foreground' : 'bg-primary/12 text-primary dark:bg-primary/20',
        )}
      >
        {text || <UserRound className={s.icon} />}
      </span>
      {src && failed !== src && (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(src)}
          className="absolute inset-0 size-full rounded-full object-cover"
        />
      )}
      <span
        className={cn(
          'absolute -right-1 -bottom-1 flex items-center justify-center rounded-full bg-card ring-2 ring-card',
          s.badge,
        )}
      >
        <EmployeeIaIcon className="size-[75%] text-gold-foreground dark:text-gold" />
      </span>
    </span>
  )
}

/** «Conectado ✓» / «Falta conectar» (mismo texto que Configuración › Copiloto). */
export function ConnectedChip({ person }: { person: Pick<CopilotPerson, 'connected' | 'status'> }) {
  if (person.status === 'removed') {
    return <span className="text-muted-foreground">Quitada del copiloto</span>
  }
  return person.connected ? (
    <span className="inline-flex items-center gap-1 font-medium text-success">
      <CircleCheck className="size-3.5" aria-hidden="true" />
      Conectado
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 font-medium text-warning-foreground dark:text-warning">
      <MessageCircleWarning className="size-3.5" aria-hidden="true" />
      Falta conectar
    </span>
  )
}

/** Datos de la persona en una línea que se parte en el celular (cabecera del chat directo). */
export function PersonFacts({ person }: { person: CopilotPerson }) {
  // Cada dato con su icono (sin «·»: al partirse la línea en el celular no queda un punto suelto).
  const facts: { key: string; icon: typeof Phone; text: string }[] = [
    { key: 'phone', icon: Phone, text: person.phone ?? 'Número oculto por WhatsApp' },
    ...(person.level
      ? [{ key: 'level', icon: ShieldCheck, text: COPILOT_PERSON_LEVEL_LABELS[person.level] }]
      : []),
    ...(person.status === 'excluded'
      ? [{ key: 'off', icon: PowerOff, text: 'Copiloto apagado para esta persona' }]
      : []),
    {
      key: 'user',
      icon: UserRound,
      text: person.user ? `Usuario del equipo: ${person.user.name}` : 'Sin usuario del equipo',
    },
  ]
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
      <ConnectedChip person={person} />
      {facts.map((f) => (
        <span key={f.key} className="inline-flex min-w-0 max-w-full items-center gap-1">
          <f.icon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate tabular-nums">{f.text}</span>
        </span>
      ))}
    </span>
  )
}
