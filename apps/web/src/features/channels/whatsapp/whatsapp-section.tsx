import { type WhatsappNumber, whatsappNumberSchema } from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Cloud, MessageCircle, QrCode } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import {
  InlineNotice,
  SettingsSection,
  TabSkeleton,
} from '@/features/settings/components/settings-section'
import { TwilioTemplatesDialog } from '@/features/settings/components/twilio-templates-dialog'
import { api } from '@/lib/api-client'
import { useEventBus } from '@/lib/event-bus'
import {
  hasFreeSlot,
  numbersQuery,
  overviewQuery,
  QR_POLL_MS,
  reusableProvisional,
  setActiveRoute,
  whatsappKeys,
} from './api'
import { ArchivedNumbers } from './archived-numbers'
import { type PendingAction, WhatsappConfirmDialogs } from './confirm-dialogs'
import { NOT_CONFIGURED_QR, PLAN_LIMIT_TITLE, planLimitText } from './copy'
import { MetaConnectDialog } from './meta-connect-dialog'
import { MetaTemplatesDialog } from './meta-templates-dialog'
import { NumberCard } from './number-card'
import { QrConnectDialog, type QrTarget } from './qr-connect-dialog'
import type { NumberActions } from './route-row'
import { UsageMeter } from './usage-meter'

/*
 * Conectores › Canales › WhatsApp: BANDEJAS (un número conectado = una bandeja) con sus vías.
 * Admin (`whatsapp:manage`) conecta por QR o Meta, desvincula, borra y elige la vía; el asesor ve
 * el estado (la API redacta lo técnico). Tiempo real: SSE `whatsapp.status` y `whatsapp.number`
 * invalidan las consultas; mientras una vía vincula, además se sondea cada 5 s.
 */

const EVENTS = ['whatsapp.status', 'whatsapp.number'] as const

export function WhatsappNumbersSection({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient()
  const overview = useQuery(overviewQuery)
  const list = useQuery({
    ...numbersQuery(false),
    refetchInterval: (q) =>
      q.state.data?.items.some((n) => n.routes.some((r) => r.status === 'connecting'))
        ? QR_POLL_MS
        : false,
  })
  useEventBus({
    events: EVENTS,
    onEvent: () => void qc.invalidateQueries({ queryKey: whatsappKeys.all }),
  })

  const [qr, setQr] = useState<QrTarget>(null)
  const [metaOpen, setMetaOpen] = useState(false)
  const [pending, setPending] = useState<PendingAction>(null)
  const [templates, setTemplates] = useState<Parameters<NumberActions['templates']> | null>(null)
  const [twilio, setTwilio] = useState<{ id: string; name: string } | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: whatsappKeys.all })

  const switchRoute = useMutation({
    mutationFn: (v: { numberId: string; routeId: string; disconnectOther: boolean }) =>
      setActiveRoute(v.numberId, v.routeId, v.disconnectOther),
    meta: { successMessage: 'Listo: los mensajes salen por la vía elegida' },
    onSettled: refresh,
  })
  const makeDefault = useMutation({
    mutationFn: (id: string) =>
      api.patch(
        `/v1/whatsapp/numbers/${id}`,
        { isDefault: true },
        { schema: whatsappNumberSchema },
      ),
    meta: { successMessage: 'Bandeja predeterminada actualizada' },
    onSettled: refresh,
  })

  const protection = useMutation({
    mutationFn: (v: { id: string; on: boolean }) =>
      api.patch(
        `/v1/whatsapp/numbers/${v.id}`,
        { newNumberProtection: v.on },
        { schema: whatsappNumberSchema },
      ),
    meta: { successMessage: 'Protección de número nuevo actualizada' },
    onSettled: refresh,
  })

  const actions: NumberActions = {
    connectQr: (n) => setQr({ mode: 'existing', number: n }),
    connectMeta: () => setMetaOpen(true),
    unlink: (n, r) => setPending({ kind: 'unlink', number: n, route: r }),
    deleteRoute: (n, r) => setPending({ kind: 'delete-route', number: n, route: r }),
    deleteNumber: (n) => setPending({ kind: 'delete-number', number: n }),
    templates: (n, r) => setTemplates([n, r]),
    twilioTemplates: (n, r) => setTwilio({ id: r.id, name: n.name }),
    setActive: (n, r, disconnectOther = false) =>
      switchRoute.mutate({ numberId: n.id, routeId: r.id, disconnectOther }),
    makeDefault: (n) => makeDefault.mutate(n.id),
    setProtection: (n, on) => protection.mutate({ id: n.id, on }),
    relink: (n, r) => setPending({ kind: 'relink', number: n, route: r }),
  }

  if (overview.isPending || list.isPending) return <TabSkeleton rows={2} />
  if (overview.isError || list.isError) {
    const error = overview.error ?? list.error
    return (
      <QueryErrorState
        error={error}
        onRetry={() => {
          void overview.refetch()
          void list.refetch()
        }}
      />
    )
  }
  const o = overview.data
  const numbers = list.data.items
  const provisional = reusableProvisional(numbers)
  const qrAvailable = o.evolution.configured
  // Bandeja NUEVA por QR: cabe si hay cupo o si hay una provisional vacía que se reutiliza.
  const canAddQr = hasFreeSlot(o) || provisional !== null
  const atLimit = !hasFreeSlot(o) && provisional === null
  const openNewQr = () =>
    setQr(provisional ? { mode: 'existing', number: provisional } : { mode: 'new' })

  return (
    <SettingsSection
      title="WhatsApp"
      description="Cada número conectado es una bandeja: sus conversaciones, clientes e historial quedan con el número aunque cambies la forma de conectarlo (código QR o API oficial de Meta)."
      readOnly={!canManage}
      actions={<UsageMeter used={o.numbersUsed} limit={o.numbersLimit} />}
      contentClassName="grid gap-4"
    >
      {canManage && (
        <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Button onClick={openNewQr} disabled={!qrAvailable || !canAddQr}>
            <QrCode />
            Conectar por QR
          </Button>
          <Button variant="outline" onClick={() => setMetaOpen(true)}>
            <Cloud />
            Conectar con la API de Meta
          </Button>
        </div>
      )}
      {canManage && atLimit && (
        <InlineNotice tone="warning" icon={<AlertTriangle />} title={PLAN_LIMIT_TITLE}>
          {planLimitText(o.numbersLimit)}
        </InlineNotice>
      )}
      {canManage && !qrAvailable && (
        <InlineNotice tone="info" icon={<QrCode />} title="Código QR no disponible">
          {NOT_CONFIGURED_QR}
        </InlineNotice>
      )}

      {numbers.length === 0 ? (
        <EmptyState
          titleAs="h4"
          icon={MessageCircle}
          title="Aún no conectas WhatsApp"
          description={
            canManage
              ? 'Conecta el número del negocio para que el Empleado IA empiece a atender a tus clientes.'
              : 'Cuando un administrador conecte un número, aparecerá aquí.'
          }
        />
      ) : (
        <ul
          className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-2"
          aria-label="Bandejas de WhatsApp"
        >
          <AnimatePresence initial={false}>
            {numbers.map((n) => (
              <NumberCard
                key={n.id}
                number={n}
                canManage={canManage}
                qrAvailable={qrAvailable}
                actions={actions}
                switchingRouteId={
                  switchRoute.isPending ? (switchRoute.variables?.routeId ?? null) : null
                }
              />
            ))}
          </AnimatePresence>
        </ul>
      )}

      <ArchivedNumbers
        canManage={canManage}
        qrAvailable={qrAvailable && hasFreeSlot(o)}
        onReconnect={(n: WhatsappNumber) => setQr({ mode: 'existing', number: n })}
      />

      {canManage && (
        <>
          <QrConnectDialog target={qr} numbersLimit={o.numbersLimit} onClose={() => setQr(null)} />
          <MetaConnectDialog
            open={metaOpen}
            overview={o}
            numbers={numbers}
            onClose={() => setMetaOpen(false)}
          />
          <WhatsappConfirmDialogs
            pending={pending}
            onClose={() => setPending(null)}
            onRelinkReady={(n) => setQr({ mode: 'existing', number: n })}
          />
          <MetaTemplatesDialog
            target={templates ? { number: templates[0], route: templates[1] } : null}
            onClose={() => setTemplates(null)}
          />
          <TwilioTemplatesDialog channel={twilio} onClose={() => setTwilio(null)} />
        </>
      )}
      {/* Licencia de Evolution API (Apache 2.0 con condiciones, cláusula 1.b): aviso visible
          para los administradores de que la conexión por QR lo usa. */}
      <p className="text-muted-foreground text-xs">
        La conexión por QR usa{' '}
        <a
          href="https://github.com/evolution-foundation/evolution-api"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          Evolution API
        </a>{' '}
        (licencia Apache 2.0 con condiciones).
      </p>
    </SettingsSection>
  )
}
