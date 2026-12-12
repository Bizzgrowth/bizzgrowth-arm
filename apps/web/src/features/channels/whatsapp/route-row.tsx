import type { WhatsappNumber, WhatsappRoute } from '@inmobiliaria/contracts'
import {
  AlertTriangle,
  Cloud,
  FileText,
  QrCode,
  RefreshCw,
  Send,
  Trash2,
  Unplug,
} from 'lucide-react'
import { formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { QUALITY_LABEL, ROUTE_HINT, ROUTE_LABEL, ROUTE_STATUS, receptionSince } from './copy'
import { StatusPill } from './status-pill'

/** Lo que una tarjeta puede pedir a la sección (diálogos y mutaciones viven allí). */
export interface NumberActions {
  connectQr: (n: WhatsappNumber) => void
  connectMeta: () => void
  unlink: (n: WhatsappNumber, r: WhatsappRoute) => void
  deleteRoute: (n: WhatsappNumber, r: WhatsappRoute) => void
  deleteNumber: (n: WhatsappNumber) => void
  templates: (n: WhatsappNumber, r: WhatsappRoute) => void
  twilioTemplates: (n: WhatsappNumber, r: WhatsappRoute) => void
  setActive: (n: WhatsappNumber, r: WhatsappRoute, disconnectOther?: boolean) => void
  makeDefault: (n: WhatsappNumber) => void
  /** Protección de número nuevo (QR): 7 días sin mensajes proactivos. */
  setProtection: (n: WhatsappNumber, on: boolean) => void
  /** La vía por QR no recibe → cerrar la sesión y escanear un QR nuevo. */
  relink: (n: WhatsappNumber, r: WhatsappRoute) => void
}

const ICON = { evolution: QrCode, meta: Cloud, twilio: Send } as const

/**
 * Una VÍA del número: cómo está conectado (QR / Meta / Twilio), su estado y, para quien
 * administra, sus acciones: Conectar o Reconectar, Usar para enviar, Plantillas, Desvincular y
 * Borrar vía (estas dos en el menú, separadas y con su confirmación).
 */
export function RouteRow({
  number,
  route,
  multi,
  canManage,
  actions,
  switching,
}: {
  number: WhatsappNumber
  route: WhatsappRoute
  /** El número tiene más de una vía (se marca cuál envía). */
  multi: boolean
  canManage: boolean
  actions: NumberActions
  switching: boolean
}) {
  const Icon = ICON[route.provider]
  const quality = route.qualityRating ? QUALITY_LABEL[route.qualityRating] : null
  const connected = route.status === 'connected'
  // Envía pero no recibe (la vigilancia ya reinició sin éxito y avisó).
  const lostSince = connected && route.receptionLostSince ? route.receptionLostSince : null
  const st = lostSince
    ? ({ label: 'Sin recepción', tone: 'warning' } as const)
    : ROUTE_STATUS[route.status]
  const showReconnect = (!connected || route.requiresReconnect) && route.provider !== 'twilio'
  const showUse = multi && connected && !route.active
  const showTemplates = route.provider === 'meta' && connected
  const reconnect = () =>
    route.provider === 'evolution' ? actions.connectQr(number) : actions.connectMeta()

  const entries = tidyEntries([
    canManage &&
      route.provider === 'twilio' && {
        type: 'item',
        id: 'twilio-templates',
        icon: <FileText />,
        label: 'Plantillas (Content SID)',
        onSelect: () => actions.twilioTemplates(number, route),
      },
    canManage &&
      route.status !== 'disconnected' && {
        type: 'item',
        id: 'unlink',
        icon: <Unplug />,
        label: 'Desvincular',
        onSelect: () => actions.unlink(number, route),
      },
    canManage && { type: 'separator', id: 'sep-delete' },
    canManage && {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Borrar vía',
      destructive: true,
      onSelect: () => actions.deleteRoute(number, route),
    },
  ])

  return (
    <ActionContextMenu entries={entries}>
      <li
        className={cn(
          'grid gap-2.5 rounded-xl border bg-background/60 p-2.5 sm:p-3',
          route.active && multi && 'border-primary/35 bg-primary/4',
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <span
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-lg',
              lostSince
                ? 'bg-warning/12 text-warning-foreground dark:text-warning'
                : connected
                  ? 'bg-success/12 text-success'
                  : 'bg-muted text-muted-foreground',
            )}
          >
            <Icon className="size-4.5" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 flex-1 basis-40 gap-0.5">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
              <span>{ROUTE_LABEL[route.provider]}</span>
              {route.active && multi && (
                <Badge variant="soft">
                  <Send />
                  Envía
                </Badge>
              )}
              {!route.active && multi && connected && <Badge variant="outline">En espera</Badge>}
            </p>
            <p className="truncate text-muted-foreground text-xs">
              {connected && route.connectedAt
                ? `Conectada ${formatRelative(route.connectedAt)}`
                : ROUTE_HINT[route.provider]}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {quality && <Badge variant={quality.tone}>{quality.label}</Badge>}
            <StatusPill
              tone={st.tone}
              label={st.label}
              pulse={route.status === 'connecting' || (connected && !lostSince)}
            />
            <RowActionsMenu
              entries={entries}
              label={`Más acciones de la vía ${ROUTE_LABEL[route.provider]}`}
            />
          </div>
        </div>

        {route.requiresReconnect && (
          <p className="flex items-start gap-1.5 rounded-lg bg-warning/12 px-3 py-2 text-xs">
            <AlertTriangle
              className="mt-px size-3.5 shrink-0 text-warning-foreground dark:text-warning"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold">Requiere reconectar.</strong> Actualizamos la
              seguridad de la conexión por QR: vuelve a conectarla
              {canManage ? '' : ' (lo hace un administrador)'} para que siga recibiendo mensajes.
            </span>
          </p>
        )}
        {lostSince && (
          <p className="flex items-start gap-1.5 rounded-lg bg-warning/12 px-3 py-2 text-xs">
            <AlertTriangle
              className="mt-px size-3.5 shrink-0 text-warning-foreground dark:text-warning"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold">
                Sin recepción desde {receptionSince(lostSince)}.
              </strong>{' '}
              Envía, pero no le llegan mensajes ni confirmaciones de WhatsApp y reiniciarla no lo
              arregló.{' '}
              {canManage
                ? 'Vuelve a vincular el código QR.'
                : 'Un administrador debe volver a vincular el código QR.'}
            </span>
          </p>
        )}
        {route.downSince && !connected && (
          <p
            className="flex items-start gap-1.5 rounded-lg bg-destructive/8 px-3 py-2 text-destructive text-xs"
            data-route-down
          >
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-semibold">
                Se desconectó sola (desde {receptionSince(route.downSince)}).
              </strong>{' '}
              Ya se avisó al equipo.{' '}
              {canManage ? 'Vuelve a conectarla.' : 'Un administrador debe volver a conectarla.'}
            </span>
          </p>
        )}
        {canManage && route.lastError && route.status !== 'connected' && (
          <p className="flex items-start gap-1.5 rounded-lg bg-destructive/8 px-3 py-2 text-destructive text-xs">
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {route.lastError}
          </p>
        )}

        {canManage && (showReconnect || showUse || showTemplates || lostSince) && (
          <div className="flex flex-wrap items-center gap-2">
            {lostSince && (
              <Button size="sm" onClick={() => actions.relink(number, route)}>
                <QrCode />
                Volver a vincular QR
              </Button>
            )}
            {showReconnect && (
              <Button
                size="sm"
                variant={route.requiresReconnect ? 'default' : 'outline'}
                onClick={reconnect}
              >
                {route.status === 'connecting' ? <QrCode /> : <RefreshCw />}
                {route.status === 'connecting'
                  ? 'Ver código QR'
                  : route.status === 'disconnected' && !route.connectedAt
                    ? 'Conectar'
                    : 'Reconectar'}
              </Button>
            )}
            {showUse && (
              <Button
                size="sm"
                variant="outline"
                loading={switching}
                onClick={() => actions.setActive(number, route)}
              >
                <Send />
                Usar para enviar
              </Button>
            )}
            {showTemplates && (
              <Button size="sm" variant="ghost" onClick={() => actions.templates(number, route)}>
                <FileText />
                Plantillas
              </Button>
            )}
          </div>
        )}
      </li>
    </ActionContextMenu>
  )
}
