import { LEAD_SUPPRESS_CONFIRMATION } from '@inmobiliaria/contracts'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useSuppressLead } from '../data-rights'

/*
 * SUPRIMIR los datos de un titular (solo admin). Confirmación fuerte: explica qué se borra
 * y qué se conserva, y exige escribir SUPRIMIR. No se puede deshacer.
 */

const REMOVED = [
  'Nombre, teléfono, correo, notas, preferencias y etiquetas',
  'Conversaciones, mensajes, audios, fotos y documentos',
  'Citas, escalaciones y sus adjuntos; memoria del Empleado IA',
  'Trazas del monitor, reintentos y avisos enviados al cliente',
]
const KEPT = [
  'La prueba de que autorizó y de esta supresión (sin IP ni navegador)',
  'Sus solicitudes como constancia del trámite (sin notas)',
  'Una huella irreversible del contacto para no volver a escribirle',
  'La auditoría (quién suprimió y cuándo)',
]

export function SuppressLeadDialog({
  leadId,
  name,
  open,
  onOpenChange,
}: {
  leadId: string
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const suppress = useSuppressLead()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const id = useId()
  useEffect(() => {
    if (open) setText('')
  }, [open])
  const confirmed = text.trim() === LEAD_SUPPRESS_CONFIRMATION

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!suppress.isPending) onOpenChange(o)
      }}
      className="sm:max-w-2xl"
      title="Suprimir los datos del titular"
      description={`Se borrarán los datos personales de ${name}. Esta acción no se puede deshacer.`}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={suppress.isPending}
          >
            Volver
          </Button>
          <Button
            variant="destructive"
            disabled={!confirmed}
            loading={suppress.isPending}
            onClick={() =>
              suppress.mutate(leadId, {
                onSuccess: () => {
                  onOpenChange(false)
                  void navigate({ to: '/leads' })
                },
              })
            }
          >
            Suprimir definitivamente
          </Button>
        </>
      }
    >
      <div className="grid gap-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <section className="rounded-xl border border-destructive/30 bg-destructive/5 p-3">
            <h3 className="mb-1.5 font-medium text-destructive">Se borra</h3>
            <ul className="grid list-disc gap-1 pl-4 text-muted-foreground">
              {REMOVED.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border bg-muted/30 p-3">
            <h3 className="mb-1.5 font-medium">Se conserva (sin datos personales)</h3>
            <ul className="grid list-disc gap-1 pl-4 text-muted-foreground">
              {KEPT.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </section>
        </div>
        <p className="text-muted-foreground">
          Antes de suprimir, si el titular hizo una consulta, exporta sus datos para enviárselos.
          Las copias de seguridad se eliminan por rotación.
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor={id}>
            <span>
              Escribe <strong className="font-semibold">{LEAD_SUPPRESS_CONFIRMATION}</strong> para
              confirmar
            </span>
          </Label>
          <Input
            id={id}
            value={text}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            aria-describedby={`${id}-hint`}
          />
          <span id={`${id}-hint`} className="sr-only">
            Confirmación obligatoria para suprimir los datos
          </span>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
