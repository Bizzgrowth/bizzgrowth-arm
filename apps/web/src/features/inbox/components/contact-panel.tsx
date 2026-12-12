import { type InboxItem, isRedacted } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  Ban,
  Building2,
  CalendarDays,
  EyeOff,
  Globe,
  Hourglass,
  Mail,
  X,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { formatPhone } from '@/components/shared/formatters'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CHANNEL_LABEL } from '@/features/channels/channel-icon'
import { cn } from '@/lib/utils'
import { leadLabel } from '../labels'
import { profileQuery } from '../tools-api'
import { ContactActions } from './contact-actions'
import { ContactAttachments } from './contact-attachments'
import { InboxLeadPanel } from './inbox-lead-panel'
import { LabelDot } from './label-dot'
import { ProfilePhoto } from './profile-photo'

/*
 * Perfil del contacto (panel lateral como "Info. del contacto" de WhatsApp): foto (la guardada, con visor en grande), nombre
 * de perfil y del CRM, número (o "Número oculto por WhatsApp"), usuario, info y empresa según la
 * vía (sin huecos: lo que la vía no da no se muestra), estado de bloqueo, enlaces a la ficha del
 * lead y sus citas, etiquetas, multimedia/documentos/enlaces y las acciones del chat.
 */

const SOURCE_NOTE: Record<string, string> = {
  meta: 'La API de WhatsApp de Meta solo comparte el nombre del perfil.',
  instagram: 'Instagram comparte el usuario y el nombre del perfil.',
  messenger: 'Messenger comparte el nombre del perfil.',
  crm: 'WhatsApp no respondió: se muestra lo que guarda el CRM.',
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 border-t px-5 py-4">
      {title && <h3 className="font-medium text-muted-foreground text-xs">{title}</h3>}
      {children}
    </section>
  )
}

export function ContactPanel({
  item,
  canWrite,
  onClose,
  onDeleted,
  mobile = false,
}: {
  item: InboxItem
  canWrite: boolean
  onClose: () => void
  onDeleted: () => void
  /** Pantalla completa en el móvil (lista → chat → perfil): "Volver" en lugar de cerrar. */
  mobile?: boolean
}) {
  const q = useQuery(profileQuery(item.conversationId))
  const p = q.data
  const name = p?.profileName || p?.name || leadLabel(item)
  const phone = p?.phone ?? item.lead.phone
  const hidden = p?.hiddenNumber ?? !!item.lead.phone?.startsWith('+lid')
  const handle = p?.channelHandle ?? item.lead.channelHandle

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-contact-panel>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={mobile ? 'Volver al chat' : 'Cerrar el perfil'}
        >
          {mobile ? <ArrowLeft /> : <X />}
        </Button>
        <h2 className="font-display font-semibold">Info. del contacto</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
        <div className="grid justify-items-center gap-2 px-5 pt-6 pb-5 text-center">
          {/* Foto guardada (miniatura al instante y la grande encima) y visor al pulsarla. */}
          <ProfilePhoto item={item} name={name} picture={p?.picture} />
          <p className="max-w-full truncate font-display font-semibold text-lg">{name}</p>
          {p?.profileName && p.name && p.profileName !== p.name && (
            <p className="text-muted-foreground text-xs">En el CRM: {p.name}</p>
          )}
          {hidden ? (
            <p className="inline-flex items-center gap-1.5 text-muted-foreground text-sm">
              <EyeOff className="size-3.5" aria-hidden="true" /> Número oculto por WhatsApp
            </p>
          ) : (
            phone && (
              <p className="text-muted-foreground text-sm tabular-nums">
                {isRedacted(phone) ? phone : formatPhone(phone)}
              </p>
            )
          )}
          {handle && <p className="text-muted-foreground text-sm">@{handle.replace(/^@/, '')}</p>}
          <p className="text-muted-foreground text-xs">{CHANNEL_LABEL[item.lead.channel]}</p>
          {item.lead.isContact && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 font-medium text-muted-foreground text-xs">
              <Hourglass className="size-3.5" aria-hidden="true" />
              Contacto · aún no responde
            </span>
          )}
          {(p?.blocked || item.blocked) && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-1 font-medium text-destructive text-xs">
              <Ban className="size-3.5" aria-hidden="true" />
              Bloqueado{p?.blocked?.byName ? ` por ${p.blocked.byName}` : ''}
              {p?.blocked && !p.blocked.providerSynced ? ' · solo en el CRM' : ''}
            </span>
          )}
        </div>

        {q.isPending ? (
          <Section>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </Section>
        ) : (
          (p?.about || p?.business || p?.isBusiness) && (
            <Section title={p?.isBusiness ? 'Cuenta de empresa' : 'Info.'}>
              {p?.about && <p className="break-words text-sm">{p.about}</p>}
              {p?.isBusiness && !p.business && (
                <p className="inline-flex items-center gap-1.5 text-sm">
                  <BadgeCheck className="size-4 text-primary" aria-hidden="true" /> WhatsApp
                  Business
                </p>
              )}
              {p?.business?.description && (
                <p className="flex gap-2 text-sm">
                  <Building2
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="break-words">{p.business.description}</span>
                </p>
              )}
              {p?.business?.email && (
                <p className="flex items-center gap-2 text-sm">
                  <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{p.business.email}</span>
                </p>
              )}
              {p?.business?.website && (
                <p className="flex items-center gap-2 text-sm">
                  <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{p.business.website}</span>
                </p>
              )}
            </Section>
          )
        )}
        {p && SOURCE_NOTE[p.source] && (
          <p className="px-5 pb-3 text-muted-foreground text-xs">{SOURCE_NOTE[p.source]}</p>
        )}

        <Section>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/leads/$id" params={{ id: item.lead.id }}>
                {item.lead.isContact ? 'Ficha del contacto' : 'Ficha del lead'} <ArrowUpRight />
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/leads/$id" params={{ id: item.lead.id }} hash="citas">
                <CalendarDays />
                {p
                  ? `${p.counts.appointments} ${p.counts.appointments === 1 ? 'cita' : 'citas'}`
                  : 'Citas'}
              </Link>
            </Button>
          </div>
          {item.labels.length > 0 && (
            <ul aria-label="Etiquetas" className="flex flex-wrap gap-1.5">
              {item.labels.map((l) => (
                <li
                  key={l.id}
                  className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs"
                >
                  <LabelDot color={l.color} /> {l.name}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section>
          <ContactAttachments conversationId={item.conversationId} counts={p?.counts} />
        </Section>

        <section className="border-t">
          <InboxLeadPanel item={item} hideHeader className="gap-4 py-4" />
        </section>

        <Section>
          <ContactActions item={item} profile={p} canWrite={canWrite} onDeleted={onDeleted} />
        </Section>
      </div>
    </div>
  )
}

export default ContactPanel

/** Contenedor del panel lateral (para el ancho del splitter en escritorio). */
export function SidePanelFrame({ width, children }: { width?: number; children: ReactNode }) {
  return (
    <aside
      aria-label="Panel del contacto"
      className={cn('flex min-h-0 shrink-0 flex-col border-l bg-card/40')}
      style={width ? { width } : undefined}
    >
      {children}
    </aside>
  )
}
