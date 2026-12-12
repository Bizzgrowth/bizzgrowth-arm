import type { LeadDetail } from '@inmobiliaria/contracts'
import { isRedacted } from '@inmobiliaria/contracts'
import type { ReactNode } from 'react'
import { formatPhone } from '@/components/shared/phone-input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CHANNEL_LABEL, ChannelIcon } from '@/features/channels/channel-icon'
import { formatCOP, formatDate } from '@/features/properties/format'
import { label } from '@/lib/labels'
import { handledByDetail, handledByNames, statusChangeText } from '../activity-labels'
import {
  HIDDEN_NUMBER,
  OPERATION_LABEL,
  PROPERTY_TYPE_LABEL,
  SOURCE_LABEL,
  SOURCE_VARIANT,
  STATUS_LABEL,
  URGENCY_LABEL,
} from '../labels'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-baseline gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

/** Cada monto sin cortes internos («$» pegado a su número); el rango solo se parte en el «–». */
const cop = (n: number) => formatCOP(n).replace(/\s/g, '\u00a0')

function budget(min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) return `${cop(min)} – ${cop(max)}`
  if (max !== undefined) return `Hasta ${cop(max)}`
  if (min !== undefined) return `Desde ${cop(min)}`
  return '—'
}

/** Datos de contacto y preferencias de búsqueda del lead. */
export function LeadProfileCard({ lead }: { lead: LeadDetail }) {
  const p = lead.preferences
  return (
    <Card>
      <CardHeader>
        <CardTitle>Perfil</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="divide-y">
          <Row label="Canal">
            <span className="inline-flex items-center gap-1.5">
              <ChannelIcon channel={lead.channel} />
              {CHANNEL_LABEL[lead.channel]}
              {lead.channelHandle && (
                <span className="text-muted-foreground">{lead.channelHandle}</span>
              )}
            </span>
          </Row>
          {lead.profileName && (
            // Nombre del perfil (solo para el equipo; el asistente no lo usa para saludar).
            <Row label={`Nombre en ${CHANNEL_LABEL[lead.channel]}`}>
              <span className="grid gap-0.5">
                <span>{lead.profileName}</span>
                {lead.nameSource === 'profile' && (
                  <span className="text-muted-foreground text-xs">
                    El Empleado IA no lo usa: le pregunta su nombre al agendar.
                  </span>
                )}
              </span>
            </Row>
          )}
          <Row label="Teléfono">
            {lead.phoneHidden ? (
              <span className="grid gap-0.5">
                <span>{HIDDEN_NUMBER}</span>
                <span className="text-muted-foreground text-xs">
                  WhatsApp ocultó el número. El Empleado IA lo reconoce igual y se lo pide al
                  agendar la visita. Si lo obtienes por otra vía, escríbelo en Editar.
                </span>
              </span>
            ) : !lead.phone ? (
              <span className="text-muted-foreground">
                Sin teléfono (el Empleado IA se lo pide al agendar la visita)
              </span>
            ) : isRedacted(lead.phone) ? (
              <span className="tabular-nums">{formatPhone(lead.phone)}</span>
            ) : (
              <a href={`tel:${lead.phone}`} className="text-primary tabular-nums hover:underline">
                {formatPhone(lead.phone)}
              </a>
            )}
          </Row>
          <Row label="Correo">
            {lead.email && isRedacted(lead.email) ? (
              lead.email
            ) : lead.email ? (
              <a href={`mailto:${lead.email}`} className="text-primary hover:underline">
                {lead.email}
              </a>
            ) : (
              '—'
            )}
          </Row>
          <Row label="Origen">
            <Badge variant={SOURCE_VARIANT[lead.source] ?? 'secondary'}>
              {label(SOURCE_LABEL, lead.source)}
            </Badge>
          </Row>
          {/* Quién respondió de verdad (el origen dice quién abrió el chat). */}
          <Row label="Atendido por">
            {lead.handledBy ? (
              <span className="grid gap-0.5" data-testid="lead-handled-by">
                <span>{handledByNames(lead.handledBy, lead.handlers)}</span>
                <span className="text-muted-foreground text-xs">
                  {handledByDetail(lead.handledBy)}
                </span>
              </span>
            ) : (
              <span className="text-muted-foreground">Nadie le ha respondido aún</span>
            )}
          </Row>
          {lead.statusChange && !lead.isContact && (
            <Row label="Estado">
              <span data-testid="lead-status-change">
                {STATUS_LABEL[lead.status]}
                <span className="text-muted-foreground">
                  {' · '}
                  {statusChangeText(lead.statusChange)}
                </span>
              </span>
            </Row>
          )}
          <Row label="Creado">{formatDate(lead.createdAt)}</Row>
        </dl>
        <div className="grid gap-1">
          <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
            Busca
          </h3>
          <dl className="divide-y">
            <Row label="Operación">
              {p.operation_type ? label(OPERATION_LABEL, p.operation_type) : '—'}
            </Row>
            <Row label="Tipo">
              {p.property_type?.length
                ? p.property_type.map((t) => label(PROPERTY_TYPE_LABEL, t)).join(', ')
                : '—'}
            </Row>
            <Row label="Presupuesto">
              <span className="tabular-nums">{budget(p.budget_min, p.budget_max)}</span>
            </Row>
            <Row label="Habitaciones">
              {p.bedrooms_min !== undefined ? `${p.bedrooms_min} o más` : '—'}
            </Row>
            <Row label="Ciudad">{p.city ?? '—'}</Row>
            <Row label="Urgencia">{p.urgency ? label(URGENCY_LABEL, p.urgency) : '—'}</Row>
          </dl>
          {p.zones && p.zones.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 pt-2" aria-label="Zonas de interés">
              {p.zones.map((z) => (
                <li key={z}>
                  <Badge variant="soft">{z}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        {lead.conversationSummary && (
          <p className="rounded-xl bg-muted/60 p-3 text-muted-foreground text-sm">
            {lead.conversationSummary}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
