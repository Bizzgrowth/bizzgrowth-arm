import { type EscalationDetail, isRedacted } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Building2, ExternalLink, Mail, Phone, UserRound } from 'lucide-react'
import {
  formatDateTime,
  formatMoney,
  formatPhone,
  formatRelative,
} from '@/components/shared/formatters'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  LEAD_OPERATION_LABELS,
  LEAD_URGENCY_LABELS,
  label,
  PROPERTY_TYPE_LABELS,
} from '@/lib/labels'
import { contactInitials } from '@/lib/utils'
import { Info, Section } from './parts'

const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '')}`

/** Columna lateral del detalle: cliente, inmueble, proveedor y seguimiento. */
export function DetailSidebar({
  escalation: e,
  assignedName,
}: {
  escalation: EscalationDetail
  assignedName: string | null
}) {
  return (
    <aside className="grid content-start gap-6 lg:sticky lg:top-24">
      <Section title="Cliente">
        {e.lead ? (
          <div className="grid gap-3 text-sm">
            <div className="flex items-center gap-3">
              <Avatar className="size-10">
                {e.lead.avatarUrl && <AvatarImage src={e.lead.avatarUrl} alt="" />}
                <AvatarFallback>
                  {contactInitials({ name: e.lead.name, phone: e.lead.phone }) || (
                    <UserRound className="size-4" />
                  )}
                </AvatarFallback>
              </Avatar>
              <div className="grid min-w-0">
                <span className="truncate font-medium">{e.lead.name ?? 'Sin nombre'}</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {formatPhone(e.lead.phone)}
                </span>
              </div>
            </div>
            {e.lead.email && !isRedacted(e.lead.email) && (
              <a
                href={`mailto:${e.lead.email}`}
                className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground"
              >
                <Mail className="size-4" aria-hidden="true" />
                {e.lead.email}
              </a>
            )}
            <Preferences prefs={e.lead.preferences} />
            <div className="flex flex-wrap gap-2">
              {e.lead.phone && !isRedacted(e.lead.phone) && (
                <Button size="sm" variant="outline" asChild>
                  <a href={waLink(e.lead.phone)} target="_blank" rel="noreferrer">
                    <Phone />
                    WhatsApp
                  </a>
                </Button>
              )}
              <Button size="sm" variant="ghost" asChild>
                <Link to="/leads/$id" params={{ id: e.lead.id }}>
                  Ver lead
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">Sin lead asociado.</p>
        )}
      </Section>

      {e.property && (
        <Section title="Inmueble" icon={<Building2 className="size-4" />}>
          <div className="grid gap-1 text-sm">
            <span className="font-mono text-muted-foreground text-xs">
              {e.property.propertyCode}
            </span>
            <span className="font-medium">{e.property.title}</span>
            {e.property.address && (
              <span className="text-muted-foreground">{e.property.address}</span>
            )}
            <Button size="sm" variant="ghost" asChild className="mt-2 -ml-2 w-fit">
              <Link to="/properties/$id" params={{ id: e.property.id }}>
                Ver propiedad
                <ExternalLink />
              </Link>
            </Button>
          </div>
        </Section>
      )}

      {e.provider && (
        <Section title="Proveedor / propietario">
          <div className="grid gap-1 text-sm">
            <span className="font-medium">{e.provider.name}</span>
            {isRedacted(e.provider.phone) ? (
              <span className="text-muted-foreground tabular-nums">
                {formatPhone(e.provider.phone)}
              </span>
            ) : (
              <a
                href={waLink(e.provider.phone)}
                target="_blank"
                rel="noreferrer"
                className="text-muted-foreground tabular-nums hover:text-foreground"
              >
                {formatPhone(e.provider.phone)}
              </a>
            )}
          </div>
        </Section>
      )}

      <Section title="Seguimiento">
        <dl className="grid gap-3 text-sm">
          <Info label="Responsable">{assignedName ?? 'Sin asignar'}</Info>
          {e.assignedAt && <Info label="Tomada">{formatDateTime(e.assignedAt)}</Info>}
          {e.resolvedAt && <Info label="Resuelta">{formatDateTime(e.resolvedAt)}</Info>}
          {e.closedAt && <Info label="Cerrada">{formatDateTime(e.closedAt)}</Info>}
          <Info label="Actualizada">{formatRelative(e.updatedAt)}</Info>
        </dl>
      </Section>
    </aside>
  )
}

/** Preferencias del lead (`leads.preferences`, snake_case) + claves heredadas de v1. */
const PREF_LABELS: Record<string, string> = {
  operation_type: 'Operación',
  property_type: 'Tipo',
  zones: 'Zonas',
  zone: 'Zona',
  city: 'Ciudad',
  budget_min: 'Presupuesto mín.',
  budget_max: 'Presupuesto',
  bedrooms_min: 'Habitaciones',
  bedrooms: 'Habitaciones',
  urgency: 'Urgencia',
}

const MONEY_PREFS = new Set(['budget_min', 'budget_max'])

/** Texto de un valor de preferencia: traduce los códigos de enum y formatea montos. */
function prefValue(key: string, v: string | number): string {
  if (typeof v === 'number') return MONEY_PREFS.has(key) ? formatMoney(v) : String(v)
  if (key === 'operation_type') return label(LEAD_OPERATION_LABELS, v)
  if (key === 'property_type') return label(PROPERTY_TYPE_LABELS, v)
  if (key === 'urgency') return label(LEAD_URGENCY_LABELS, v)
  return v
}

function Preferences({ prefs }: { prefs: Record<string, unknown> }) {
  const entries = Object.entries(prefs).flatMap(([k, v]): [string, string][] => {
    if (!(k in PREF_LABELS)) return []
    const values = (Array.isArray(v) ? v : [v]).filter(
      (x): x is string | number =>
        (typeof x === 'string' && x.trim() !== '') || typeof x === 'number',
    )
    return values.length > 0 ? [[k, values.map((x) => prefValue(k, x)).join(', ')]] : []
  })
  if (entries.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {entries.map(([k, text]) => (
        <span key={k} className="rounded-full bg-muted px-2 py-0.5 text-xs">
          <span className="text-muted-foreground">{PREF_LABELS[k]}:</span> {text}
        </span>
      ))}
    </div>
  )
}
