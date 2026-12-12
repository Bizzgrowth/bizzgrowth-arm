import { routeStatusSchema, type WhatsappNumber, type WhatsappRoute } from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Archive, QrCode, ShieldCheck, Trash2, Unplug } from 'lucide-react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatPhone } from '@/components/shared/formatters'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { deleteConfirmed, whatsappKeys } from './api'
import {
  DELETE_NUMBER_COPY,
  DELETE_ROUTE_COPY,
  RELINK_COPY,
  ROUTE_LABEL,
  UNLINK_COPY,
} from './copy'

/*
 * Las tres acciones DISTINTAS, cada una con su confirmación:
 *  - Desvincular una vía: cierra la sesión; todo se conserva y se puede reconectar.
 *  - Borrar una vía: la elimina (también en el proveedor); la bandeja y sus datos quedan.
 *  - Borrar la bandeja: confirmación fuerte; con historial se ARCHIVA (nada se pierde).
 * «Volver a vincular» (la línea por QR no recibe) = desvincular + abrir el QR nuevo.
 */

export type PendingAction =
  | { kind: 'unlink'; number: WhatsappNumber; route: WhatsappRoute }
  | { kind: 'relink'; number: WhatsappNumber; route: WhatsappRoute }
  | { kind: 'delete-route'; number: WhatsappNumber; route: WhatsappRoute }
  | { kind: 'delete-number'; number: WhatsappNumber }
  | null

function Keeps({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2.5 rounded-xl border border-success/25 bg-success/8 px-3.5 py-3 text-sm">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

const who = (n: WhatsappNumber) =>
  n.phoneE164 ? `${n.name} · ${formatPhone(n.phoneE164)}` : n.name

export function WhatsappConfirmDialogs({
  pending,
  onClose,
  onRelinkReady,
}: {
  pending: PendingAction
  onClose: () => void
  /** Sesión cerrada: la sección abre el diálogo del QR para escanear de nuevo. */
  onRelinkReady: (n: WhatsappNumber) => void
}) {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: whatsappKeys.all })

  const unlink = useMutation({
    mutationFn: (p: { numberId: string; routeId: string }) =>
      api.post(`/v1/whatsapp/numbers/${p.numberId}/routes/${p.routeId}/unlink`, undefined, {
        schema: routeStatusSchema,
      }),
    meta: { successMessage: 'Vía desvinculada: las conversaciones se conservan' },
    onSuccess: onClose,
    onSettled: refresh,
  })

  const relink = useMutation({
    mutationFn: (p: { number: WhatsappNumber; routeId: string }) =>
      api.post(`/v1/whatsapp/numbers/${p.number.id}/routes/${p.routeId}/unlink`, undefined, {
        schema: routeStatusSchema,
      }),
    onSuccess: (_s, p) => {
      onClose()
      onRelinkReady(p.number)
    },
    onSettled: refresh,
  })

  const removeRoute = useMutation({
    mutationFn: (p: { numberId: string; routeId: string }) =>
      deleteConfirmed(`/v1/whatsapp/numbers/${p.numberId}/routes/${p.routeId}`),
    meta: { successMessage: 'Vía borrada: la bandeja y sus conversaciones siguen' },
    onSuccess: onClose,
    onSettled: refresh,
  })

  const removeNumber = useMutation({
    mutationFn: (id: string) => deleteConfirmed(`/v1/whatsapp/numbers/${id}`),
    onSuccess: (res) => {
      if (res.outcome === 'archived') {
        toast.success('Bandeja archivada', {
          description: 'Sus conversaciones, clientes e historial se conservan.',
        })
      } else {
        toast.success('Bandeja borrada')
      }
      onClose()
    },
    onSettled: refresh,
  })

  const route = pending && pending.kind !== 'delete-number' ? pending : null
  const via = route ? ROUTE_LABEL[route.route.provider] : ''

  return (
    <>
      <ConfirmDialog
        open={pending?.kind === 'unlink'}
        onOpenChange={(o) => !o && onClose()}
        title={UNLINK_COPY.title(via)}
        description={route ? who(route.number) : undefined}
        confirmLabel={UNLINK_COPY.confirm}
        loading={unlink.isPending}
        onConfirm={() =>
          route && unlink.mutate({ numberId: route.number.id, routeId: route.route.id })
        }
      >
        <div className="grid gap-3 text-sm">
          <p className="flex gap-2.5">
            <Unplug className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{route ? UNLINK_COPY[route.route.provider] : ''}</span>
          </p>
          <Keeps>{UNLINK_COPY.keeps}</Keeps>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === 'relink'}
        onOpenChange={(o) => !o && onClose()}
        title={RELINK_COPY.title}
        description={route ? who(route.number) : undefined}
        confirmLabel={RELINK_COPY.confirm}
        loading={relink.isPending}
        onConfirm={() => route && relink.mutate({ number: route.number, routeId: route.route.id })}
      >
        <div className="grid gap-3 text-sm">
          <p className="flex gap-2.5">
            <QrCode className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{RELINK_COPY.body}</span>
          </p>
          <Keeps>{UNLINK_COPY.keeps}</Keeps>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === 'delete-route'}
        onOpenChange={(o) => !o && onClose()}
        title={DELETE_ROUTE_COPY.title(via)}
        description={route ? who(route.number) : undefined}
        confirmLabel={DELETE_ROUTE_COPY.confirm}
        destructive
        loading={removeRoute.isPending}
        onConfirm={() =>
          route && removeRoute.mutate({ numberId: route.number.id, routeId: route.route.id })
        }
      >
        <div className="grid gap-3 text-sm">
          <p className="flex gap-2.5">
            <Trash2 className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
            <span>{DELETE_ROUTE_COPY.body}</span>
          </p>
          <Keeps>{DELETE_ROUTE_COPY.keeps}</Keeps>
        </div>
      </ConfirmDialog>

      <DeleteNumberDialog
        number={pending?.kind === 'delete-number' ? pending.number : null}
        loading={removeNumber.isPending}
        onClose={onClose}
        onConfirm={(id) => removeNumber.mutate(id)}
      />
    </>
  )
}

/** Confirmación FUERTE: hay que marcar que se entiende antes de poder borrar. */
function DeleteNumberDialog({
  number,
  loading,
  onClose,
  onConfirm,
}: {
  number: WhatsappNumber | null
  loading: boolean
  onClose: () => void
  onConfirm: (id: string) => void
}) {
  const [ack, setAck] = useState(false)
  const id = useId()
  const open = number !== null
  useEffect(() => {
    if (open) setAck(false)
  }, [open])
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !loading) onClose()
      }}
      title={DELETE_NUMBER_COPY.title(number?.name ?? '')}
      description={number?.phoneE164 ? formatPhone(number.phoneE164) : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Volver
          </Button>
          <Button
            variant="destructive"
            loading={loading}
            disabled={!ack}
            onClick={() => number && onConfirm(number.id)}
          >
            {DELETE_NUMBER_COPY.confirm}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 text-sm">
        <p className="flex gap-2.5">
          <Trash2 className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span>{DELETE_NUMBER_COPY.body}</span>
        </p>
        <p className="flex gap-2.5 rounded-xl border border-info/25 bg-info/8 px-3.5 py-3">
          <Archive className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
          <span>
            {DELETE_NUMBER_COPY.archive} {DELETE_NUMBER_COPY.never}
          </span>
        </p>
        <div className="flex items-start gap-2.5 pt-1">
          <Checkbox
            id={id}
            checked={ack}
            onCheckedChange={(v) => setAck(v === true)}
            className="mt-0.5"
          />
          <Label htmlFor={id} className="font-normal leading-snug">
            {DELETE_NUMBER_COPY.ack}
          </Label>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
