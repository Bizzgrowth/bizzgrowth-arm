import { type NumberConnectResult, whatsappNumberSchema } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, GitMerge, RefreshCw, Smartphone } from 'lucide-react'
import { m } from 'motion/react'
import { useEffect } from 'react'
import { formatPhone } from '@/components/shared/formatters'
import { Button } from '@/components/ui/button'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { ease } from '@/motion/presets'
import { QR_POLL_FAST_MS, routeStatusQuery, whatsappKeys } from './api'
import { PAIRING_STEPS, QR_STEPS } from './copy'

/** Evolution renueva el QR cada ~40 s: la barra lo muestra y vuelve a llenarse con cada QR. */
const QR_LIFETIME_S = 40

/**
 * Vinculando por QR: sondea `…/routes/:routeId/status` mientras está `connecting` (el SSE
 * `whatsapp.status` además invalida la consulta) y muestra cada estado: esperando escaneo,
 * conectado con el número detectado (y si se unió a una bandeja existente), desconectado o error.
 */
/** Tiempo que se ve «Conectado» antes de cerrarse sola (si no hay avisos que leer). */
const AUTO_CLOSE_MS = 2000

export function QrLinking({
  result,
  pollMs,
  regenerating,
  onRegenerate,
  onClose,
}: {
  result: NumberConnectResult
  pollMs: number
  regenerating: boolean
  onRegenerate: () => void
  onClose: () => void
}) {
  const qc = useQueryClient()
  const status = useQuery({
    ...routeStatusQuery(result.number.id, result.route.id),
    initialData: result.route,
    refetchInterval: (q) =>
      q.state.data?.status !== 'connecting'
        ? false
        : q.state.data.qrCode || q.state.data.pairingCode
          ? pollMs
          : Math.min(pollMs, QR_POLL_FAST_MS),
  })
  const s = status.data
  const connected = s.status === 'connected'
  // Al vincular, la vía puede haberse UNIDO a otra bandeja del mismo número (`numberId` cambia).
  const numberId = s.numberId || result.number.id
  const number = useQuery({
    queryKey: [...whatsappKeys.all, 'number', numberId],
    queryFn: ({ signal }) =>
      api.get(`/v1/whatsapp/numbers/${numberId}`, { schema: whatsappNumberSchema, signal }),
    enabled: connected,
  })

  useEffect(() => {
    if (s.status === 'connected' || s.status === 'error') {
      void qc.invalidateQueries({ queryKey: whatsappKeys.numbers(false) })
      void qc.invalidateQueries({ queryKey: whatsappKeys.overview() })
    }
  }, [s.status, qc])

  const joined = numberId !== result.number.id
  const needsReading = joined || !!number.data?.routeChoiceNeeded
  // Conectado y sin nada que leer: «Conectado» un momento y la ventana se cierra sola.
  useEffect(() => {
    if (!connected || !number.isSuccess || needsReading) return
    const t = setTimeout(onClose, AUTO_CLOSE_MS)
    return () => clearTimeout(t)
  }, [connected, number.isSuccess, needsReading, onClose])

  if (connected) {
    const n = number.data
    return (
      <div className="grid gap-5">
        <Connected phone={s.phoneNumber ?? n?.phoneE164 ?? null} />
        {joined && n && (
          <InlineNotice tone="info" icon={<GitMerge />} title="Este número ya estaba en tu cuenta">
            La conexión por QR se unió a la bandeja «{n.name}». No se duplicó nada: sus
            conversaciones y clientes siguen en el mismo lugar.
          </InlineNotice>
        )}
        {n?.routeChoiceNeeded && (
          <InlineNotice tone="warning" icon={<AlertTriangle />} title="¿Qué vía usar para enviar?">
            Este número también está conectado por otra vía. Elige en su tarjeta por cuál salen los
            mensajes; mientras tanto sigue la que ya estaba activa.
          </InlineNotice>
        )}
        <div className="flex justify-end">
          <Button onClick={onClose}>Listo</Button>
        </div>
      </div>
    )
  }

  if (s.status === 'error' || s.status === 'disconnected') {
    return (
      <div className="grid gap-5">
        <InlineNotice
          tone="destructive"
          icon={<AlertTriangle />}
          title={
            s.status === 'error' ? 'No se pudo vincular el número' : 'El celular se desvinculó'
          }
        >
          {s.lastError ??
            'El código expiró o la sesión se cerró. Genera otro código e intenta de nuevo.'}
        </InlineNotice>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose}>
            Cerrar
          </Button>
          <Button onClick={onRegenerate} loading={regenerating}>
            <RefreshCw />
            Generar otro código
          </Button>
        </div>
      </div>
    )
  }

  const pairing = !s.qrCode && s.pairingCode
  return (
    <div className="grid gap-5">
      <div className="grid items-start gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
        {pairing ? (
          <div className="grid justify-items-center gap-2 rounded-2xl border bg-muted/30 px-6 py-8 text-center">
            <Smartphone className="size-6 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground text-xs">Código de vinculación</span>
            <span className="font-bold font-mono text-3xl tracking-[0.25em]">{s.pairingCode}</span>
          </div>
        ) : (
          <QrImage src={s.qrCode} />
        )}
        <div className="grid gap-3">
          <p className="font-display font-semibold text-base">
            {pairing ? 'Escribe el código en tu celular' : 'Escanea el código con tu celular'}
          </p>
          <ol className="grid gap-2 text-sm">
            {(pairing ? PAIRING_STEPS : QR_STEPS).map((step, i) => (
              <li key={step} className="flex gap-2.5">
                <span className="flex size-5.5 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-xs tabular-nums">
                  {i + 1}
                </span>
                <span className="text-muted-foreground">{step}</span>
              </li>
            ))}
          </ol>
          <p className="flex items-center gap-2 text-muted-foreground text-xs" aria-live="polite">
            <span className="relative flex size-2.5" aria-hidden="true">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-warning opacity-75 motion-reduce:animate-none" />
              <span className="relative inline-flex size-2.5 rounded-full bg-warning" />
            </span>
            Esperando el escaneo… el código se renueva solo.
          </p>
        </div>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onClose}>
          Terminar después
        </Button>
        <Button variant="ghost" onClick={onRegenerate} loading={regenerating}>
          <RefreshCw />
          Generar otro
        </Button>
      </div>
    </div>
  )
}

function QrImage({ src }: { src: string | null }) {
  return (
    <div className="mx-auto grid w-56 gap-2">
      <div className="relative size-56 overflow-hidden rounded-2xl border bg-white p-3 shadow-inner">
        {src ? (
          <m.img
            key={src}
            src={src}
            alt="Código QR para vincular WhatsApp"
            className="size-full"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3, ease: ease.outExpo }}
          />
        ) : (
          <div className="skeleton-surface size-full rounded-lg">
            <span className="sr-only">Generando código QR…</span>
          </div>
        )}
        {/* Línea de "escaneo" decorativa (solo transform; con movimiento reducido no se mueve). */}
        <m.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-3 h-0.5 rounded-full bg-primary/60 shadow-[0_0_12px_2px] shadow-primary/40 motion-reduce:hidden"
          animate={{ y: [0, 200, 0] }}
          transition={{ duration: 2.4, ease: 'easeInOut', repeat: Number.POSITIVE_INFINITY }}
        />
      </div>
      {src && (
        <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <m.div
            key={src}
            className="h-full origin-left rounded-full bg-primary/70"
            initial={{ scaleX: 1 }}
            animate={{ scaleX: 0 }}
            transition={{ duration: QR_LIFETIME_S, ease: 'linear' }}
          />
        </div>
      )}
    </div>
  )
}

function Connected({ phone }: { phone: string | null }) {
  return (
    <div className="grid justify-items-center gap-3 py-4 text-center">
      <div className="relative">
        <m.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-success/25"
          initial={{ scale: 0.6, opacity: 0.8 }}
          animate={{ scale: 1.9, opacity: 0 }}
          transition={{ duration: 1.2, ease: ease.out, repeat: 1 }}
        />
        <m.span
          className="relative flex size-16 items-center justify-center rounded-full bg-success text-success-foreground shadow-lg"
          initial={{ scale: 0, rotate: -45 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 16 }}
        >
          <Check className="size-8" strokeWidth={3} aria-hidden="true" />
        </m.span>
      </div>
      <m.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15, duration: 0.35, ease: ease.outExpo }}
        className="grid gap-1"
      >
        <p className="font-display font-semibold text-lg" role="status">
          ¡WhatsApp conectado!
        </p>
        <p className="text-muted-foreground text-sm">
          {phone ? (
            <>
              Número detectado:{' '}
              <span className="font-medium text-foreground tabular-nums">{formatPhone(phone)}</span>
            </>
          ) : (
            'El Empleado IA ya puede responder.'
          )}
        </p>
      </m.div>
    </div>
  )
}
