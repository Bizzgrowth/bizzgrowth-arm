import type { WhatsappNumber, WhatsappRoute } from '@inmobiliaria/contracts'
import {
  Ban,
  Cloud,
  FlaskConical,
  GitFork,
  MessageCircle,
  QrCode,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react'
import { m } from 'motion/react'
import { lazy, Suspense, useId, useState } from 'react'
import { formatPhone } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { listItem, spring } from '@/motion/presets'
import { NUMBER_STATE, ROUTE_LABEL } from './copy'
import { type NumberActions, RouteRow } from './route-row'
import { StatusPill } from './status-pill'

// Contactos bloqueados de esta línea (se carga al abrirlo).
const BlockedDialog = lazy(() => import('@/features/inbox/components/blocked-dialog'))

/**
 * Tarjeta de una BANDEJA (= un número): nombre, número, estado y sus vías. Si el mismo número
 * quedó conectado por dos vías, pregunta "¿Qué vía usar para enviar?" (solo admin). El asesor ve
 * el estado sin datos técnicos ni acciones (la API ya los redacta: FIELD_POLICY.whatsapp).
 */
export function NumberCard({
  number,
  canManage,
  qrAvailable,
  actions,
  switchingRouteId,
}: {
  number: WhatsappNumber
  canManage: boolean
  qrAvailable: boolean
  actions: NumberActions
  switchingRouteId: string | null
}) {
  const connectedRoutes = number.routes.filter((r) => r.status === 'connected')
  // Todas sus vías conectadas envían pero no reciben → el número no está atendiendo.
  const noReception =
    connectedRoutes.length > 0 && connectedRoutes.every((r) => r.receptionLostSince)
  const st = noReception
    ? ({ label: 'Sin recepción', tone: 'warning' } as const)
    : NUMBER_STATE[number.state]
  const multi = number.routes.length > 1
  const hasEvolution = number.routes.some((r) => r.provider === 'evolution')
  const hasMeta = number.routes.some((r) => r.provider === 'meta')
  const live = number.state === 'connected' && !noReception
  const [blockedOpen, setBlockedOpen] = useState(false)
  const protectedUntil =
    number.warmupUntil && new Date(number.warmupUntil) > new Date()
      ? new Date(number.warmupUntil)
      : null

  const entries = tidyEntries([
    canManage &&
      !number.isDefault && {
        type: 'item',
        id: 'default',
        icon: <Star />,
        label: 'Hacer predeterminada',
        onSelect: () => actions.makeDefault(number),
      },
    canManage &&
      hasEvolution && {
        type: 'item',
        id: 'protect',
        icon: <ShieldCheck />,
        label: protectedUntil
          ? 'Quitar protección de número nuevo'
          : 'Proteger como número nuevo (7 días)',
        onSelect: () => actions.setProtection(number, !protectedUntil),
      },
    canManage && {
      type: 'item',
      id: 'blocked',
      icon: <Ban />,
      label: 'Contactos bloqueados',
      onSelect: () => setBlockedOpen(true),
    },
    canManage && { type: 'separator', id: 'sep-delete' },
    canManage && {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Borrar bandeja',
      destructive: true,
      onSelect: () => actions.deleteNumber(number),
    },
  ])

  return (
    <ActionContextMenu entries={entries}>
      <m.li
        layout
        variants={listItem}
        initial="hidden"
        animate="visible"
        exit="exit"
        transition={spring.layout}
        className={cn(
          'grid min-w-0 content-start gap-4 rounded-2xl border bg-card p-3.5 shadow-xs sm:p-5',
          number.isDefault && 'border-primary/40 ring-1 ring-primary/15',
        )}
      >
        <div className="flex min-w-0 flex-wrap items-start gap-3">
          <span
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-xl',
              live
                ? 'bg-success/12 text-success'
                : noReception
                  ? 'bg-warning/12 text-warning-foreground dark:text-warning'
                  : 'bg-muted text-muted-foreground',
            )}
          >
            <MessageCircle className="size-5" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 flex-1 basis-44 gap-0.5">
            <h4 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-base">
              <span className="min-w-0 max-w-full truncate">{number.name}</span>
              {number.isDefault && (
                <Badge variant="soft">
                  <Star />
                  Predeterminada
                </Badge>
              )}
              {number.testMode && (
                <Badge variant="gold">
                  <FlaskConical />
                  Modo prueba
                </Badge>
              )}
              {protectedUntil && (
                <Badge
                  variant="outline"
                  title="Solo responde a quien le escribe (protección contra bloqueos de WhatsApp)"
                >
                  <ShieldCheck />
                  Número nuevo hasta el{' '}
                  {protectedUntil.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}
                </Badge>
              )}
            </h4>
            <p className="font-medium text-muted-foreground text-sm tabular-nums">
              {number.phoneE164 ? formatPhone(number.phoneE164) : 'Número sin vincular todavía'}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <StatusPill tone={st.tone} label={st.label} pulse={live} />
            <RowActionsMenu entries={entries} label={`Más acciones de ${number.name}`} />
          </div>
        </div>

        {canManage && number.routeChoiceNeeded && (
          <RouteChoice number={number} actions={actions} busy={switchingRouteId !== null} />
        )}

        {number.routes.length > 0 ? (
          <ul className="grid gap-2" aria-label={`Vías de ${number.name}`}>
            {number.routes.map((r) => (
              <RouteRow
                key={r.id}
                number={number}
                route={r}
                multi={multi}
                canManage={canManage}
                actions={actions}
                switching={switchingRouteId === r.id}
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-3.5 py-3 text-muted-foreground text-sm">
            Esta bandeja no tiene ninguna vía. Conéctala por código QR o con la API de Meta: sus
            conversaciones siguen aquí.
          </p>
        )}

        {canManage && (!hasEvolution || !hasMeta) && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {!hasEvolution && (
              <Button
                size="sm"
                variant="outline"
                disabled={!qrAvailable}
                onClick={() => actions.connectQr(number)}
              >
                <QrCode />
                Conectar por QR
              </Button>
            )}
            {!hasMeta && (
              <Button size="sm" variant="ghost" onClick={actions.connectMeta}>
                <Cloud />
                Agregar la API de Meta
              </Button>
            )}
          </div>
        )}
        {blockedOpen && (
          <Suspense fallback={null}>
            <BlockedDialog
              open={blockedOpen}
              onOpenChange={setBlockedOpen}
              numberId={number.id}
              title={`Bloqueados en ${number.name}`}
            />
          </Suspense>
        )}
      </m.li>
    </ActionContextMenu>
  )
}

/** "¿Qué vía usar para enviar?": aparece cuando el mismo número quedó con dos vías conectadas. */
function RouteChoice({
  number,
  actions,
  busy,
}: {
  number: WhatsappNumber
  actions: NumberActions
  busy: boolean
}) {
  const [disconnectOther, setDisconnectOther] = useState(false)
  const id = useId()
  const connected = number.routes.filter((r) => r.status === 'connected')
  const choose = (r: WhatsappRoute) => actions.setActive(number, r, disconnectOther)
  return (
    <section
      aria-labelledby={`${id}-t`}
      className="grid gap-3 rounded-xl border border-gold/45 bg-gold/10 p-3.5"
    >
      <div className="flex gap-2.5">
        <GitFork
          className="mt-0.5 size-4 shrink-0 text-gold-foreground dark:text-gold"
          aria-hidden="true"
        />
        <div className="grid gap-1">
          <p id={`${id}-t`} className="font-semibold text-sm">
            ¿Qué vía usar para enviar?
          </p>
          <p className="text-muted-foreground text-xs">
            Este número está conectado por{' '}
            {connected.map((r) => ROUTE_LABEL[r.provider]).join(' y ')}. Los mensajes de los
            clientes entran por las dos, sin duplicarse; las respuestas salen por una sola. Las
            conversaciones no cambian.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {connected.map((r) => (
          <Button
            key={r.id}
            size="sm"
            variant={r.active ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => choose(r)}
          >
            {r.active ? `Seguir con ${ROUTE_LABEL[r.provider]}` : `Usar ${ROUTE_LABEL[r.provider]}`}
          </Button>
        ))}
      </div>
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={`${id}-d`}
          checked={disconnectOther}
          onCheckedChange={(v) => setDisconnectOther(v === true)}
          className="mt-0.5"
        />
        <Label htmlFor={`${id}-d`} className="font-normal text-xs leading-snug">
          Además, desvincular la otra vía (se conserva todo y puedes reconectarla)
        </Label>
      </div>
    </section>
  )
}
