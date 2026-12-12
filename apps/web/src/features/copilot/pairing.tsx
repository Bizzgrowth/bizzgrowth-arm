import {
  COPILOT_PAIRING_MINUTES,
  type CopilotMember,
  type CopilotPairingCode,
  isCopilotMemberRecognized,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, Copy, MessageCircleWarning, Smartphone, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatPhone } from '@/components/shared/phone-input'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { copilotQuery } from './api'
import { usePairingCode } from './switch-api'

/*
 * «WhatsApp: Conectado ✓ / Falta conectar» de una persona y el CÓDIGO DE VINCULACIÓN.
 * WhatsApp oculta cada vez más el número: la persona prueba que tiene ese WhatsApp enviando a la
 * línea «COPILOTO 482913». El código se muestra una sola vez (en la base solo queda su hash), vale
 * 15 minutos y generar otro invalida el anterior. Mientras el panel está abierto se consulta la
 * lista cada pocos segundos para mostrar «¡Conectado!» apenas llegue el mensaje.
 */

const left = (iso: string, now: number) => {
  const s = Math.max(0, Math.round((new Date(iso).getTime() - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Línea «WhatsApp: …» con el botón «Conectar WhatsApp». */
export function WhatsappStatus({
  member: x,
  onCode,
}: {
  member: CopilotMember
  onCode: (c: CopilotPairingCode) => void
}) {
  const pairing = usePairingCode()
  const on = x.status === 'authorized'
  const connect = () =>
    pairing.mutate(x.id, { onSuccess: onCode, onError: (err) => toast.error(err.message) })
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-muted-foreground">WhatsApp:</span>
      {isCopilotMemberRecognized(x) ? (
        <span className="inline-flex items-center gap-1 font-medium text-success">
          <CircleCheck className="size-3.5" aria-hidden="true" />
          Conectado
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1 font-medium text-warning">
            <MessageCircleWarning className="size-3.5" aria-hidden="true" />
            Falta conectar
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={connect}
            loading={pairing.isPending}
            disabled={!on}
            title={on ? undefined : 'Enciende el copiloto para esta persona para conectarla'}
          >
            <Smartphone aria-hidden="true" />
            Conectar WhatsApp
          </Button>
        </>
      )}
    </div>
  )
}

/** El código, la instrucción exacta y la cuenta regresiva; avisa cuando ya quedó conectado. */
export function PairingPanel({ code, onClose }: { code: CopilotPairingCode; onClose: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  const config = useQuery({ ...copilotQuery(), refetchInterval: 4000 })
  const member = config.data?.members.find((m) => m.id === code.memberId)
  const done = Boolean(member && isCopilotMemberRecognized(member))
  const expired = new Date(code.expiresAt).getTime() <= now
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const line = code.linePhone ? formatPhone(code.linePhone) : 'la línea de WhatsApp por QR'
  const copy = () =>
    navigator.clipboard
      .writeText(code.message)
      .then(() => toast.success('Mensaje copiado'))
      .catch(() => toast.error('No se pudo copiar: escríbelo a mano'))

  if (done) {
    return (
      <div
        role="status"
        className="flex items-center justify-between gap-3 rounded-xl border border-success/40 bg-success/5 px-3 py-2.5 text-sm"
      >
        <span className="flex items-center gap-2">
          <CircleCheck className="size-4 text-success" aria-hidden="true" />
          ¡Listo! El WhatsApp de {code.memberName} ya está conectado.
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      </div>
    )
  }
  return (
    <section
      aria-label={`Código para conectar el WhatsApp de ${code.memberName}`}
      className="grid gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-4"
    >
      <div className="grid justify-items-start gap-0.5">
        <span className="text-muted-foreground text-xs">Código (un solo uso)</span>
        <span
          className="font-mono font-semibold text-2xl tracking-[0.2em] tabular-nums"
          data-testid="pairing-code"
        >
          {code.code}
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {expired
            ? 'Venció: genera uno nuevo'
            : `Vence en ${left(code.expiresAt, now)} (${COPILOT_PAIRING_MINUTES} min)`}
        </span>
      </div>
      <p className="text-pretty text-sm">
        Desde el WhatsApp de <strong>{code.memberName}</strong>, envía a la línea{' '}
        <strong className="whitespace-nowrap">{line}</strong> el mensaje:{' '}
        <strong className="whitespace-nowrap font-mono">{code.message}</strong>
        <span className="mt-1 block text-muted-foreground text-xs">
          En un grupo con «Copiloto del equipo» también vale, mencionando a la línea.
        </span>
      </p>
      <div className="flex gap-2 sm:flex-col">
        <Button type="button" size="sm" variant="outline" onClick={copy} disabled={expired}>
          <Copy aria-hidden="true" />
          Copiar mensaje
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          <X aria-hidden="true" />
          Cerrar
        </Button>
      </div>
    </section>
  )
}
