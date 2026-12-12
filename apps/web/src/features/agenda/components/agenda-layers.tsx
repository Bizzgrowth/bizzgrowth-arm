import type { AgendaPreview } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import {
  Building,
  CalendarDays,
  Clock,
  House,
  type LucideIcon,
  Sparkles,
  UserRound,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { summarizeWeek, teamWeek } from '../format'

function Layer({
  icon: Icon,
  title,
  children,
  link,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
  link?: ReactNode
}) {
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3">
      <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="grid gap-0.5">
        <p className="font-medium text-sm">{title}</p>
        <div className="text-muted-foreground text-xs">{children}</div>
        {link && <div className="pt-0.5 text-xs">{link}</div>}
      </div>
    </li>
  )
}

const editLink = (label: string) => (
  <Link
    to="/appointments/agenda"
    className="font-medium text-primary underline-offset-4 hover:underline"
  >
    {label}
  </Link>
)

/** Qué capas se combinan para la vista (y dónde se cambia cada una, sin tocar código). */
export function AgendaLayers({
  data,
  canSettings,
  canAssistant,
}: {
  data: AgendaPreview
  /** Ve la agenda de visitas (`settings:read`; solo lectura no): enlaces a donde se cambia cada capa. */
  canSettings: boolean
  canAssistant: boolean
}) {
  const { layers } = data
  const edit = (label: string) => (canSettings ? editLink(label) : undefined)
  const own = layers.advisors.filter((a) => !a.usesTeamHours)
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle as="h2" className="text-base">
          Qué se combina
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-4">
          <Layer icon={Clock} title="Horario del equipo" link={edit('Configuración › General')}>
            {summarizeWeek(teamWeek(layers.team)).join(' · ')}
          </Layer>
          <Layer
            icon={UserRound}
            title={layers.advisors.length === 1 ? 'Asesor' : `Asesores (${layers.advisors.length})`}
            link={edit('Horario de cada asesor')}
          >
            {own.length === 0
              ? 'Usan el horario del equipo.'
              : own.map((a) => `${a.name}: ${summarizeWeek(a.slots).join(', ')}`).join(' · ')}
          </Layer>
          {layers.property && (
            <Layer
              icon={layers.property.schedule ? Building : House}
              title={layers.property.title}
              link={
                <Link
                  to="/properties/$id"
                  params={{ id: layers.property.id }}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Ver la propiedad
                </Link>
              }
            >
              {layers.property.schedule
                ? `${layers.property.schedule.name}: ${summarizeWeek(layers.property.schedule.slots).join(' · ')}`
                : 'Sin horario propio (manda el del equipo o el del asesor).'}
            </Layer>
          )}
          {layers.owner && (
            <Layer icon={UserRound} title={`Propietario: ${layers.owner.name}`}>
              {layers.owner.slots.length
                ? summarizeWeek(layers.owner.slots).join(' · ')
                : 'Sin franjas: no restringe.'}
            </Layer>
          )}
          <Layer
            icon={CalendarDays}
            title="Fechas especiales y festivos"
            link={edit('Fechas especiales')}
          >
            {data.holidaysClosed
              ? 'Los festivos de Colombia están cerrados (nodo Horario del Empleado IA).'
              : 'Los festivos se atienden como un día normal.'}
          </Layer>
          <Layer
            icon={Sparkles}
            title="Reglas del Empleado IA"
            link={
              canAssistant && (
                <Link
                  to="/empleado-ia"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Nodo Agendamiento
                </Link>
              )
            }
          >
            Visitas de {data.durationMinutes} min, {data.bufferMinutes} min de margen, con{' '}
            {data.minNoticeHours} h de anticipación y hasta {data.horizonDays} días.
          </Layer>
        </ul>
      </CardContent>
    </Card>
  )
}
