import { AI_ALERT_WINDOW_MAX, AI_ALERT_WINDOW_MIN } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { alertsQuery, useSaveWindow } from '@/features/ai-alerts/api'
import { TargetsManager } from '@/features/ai-alerts/targets-manager'
import { cn } from '@/lib/utils'
import { tenantListQuery } from '../api'

/**
 * «Avisos cuando la IA falla» de la PLATAFORMA: si la IA no puede responder, al cliente no se le
 * envía nada y estos destinos reciben una nota corta (además de los que configure cada
 * inmobiliaria). Se edita aquí cuántos minutos pasan entre avisos del mismo tipo.
 */
export function AlertsSection() {
  const config = useQuery(alertsQuery('platform'))
  const tenants = useQuery(tenantListQuery({ page: 1 }))
  const saveWindow = useSaveWindow()
  const [minutes, setMinutes] = useState('')
  const [via, setVia] = useState<string | undefined>()
  const minutesId = useId()
  const tenantItems = tenants.data?.items ?? []
  useEffect(() => {
    if (config.data) setMinutes(String(config.data.windowMinutes))
  }, [config.data])
  // Con una sola inmobiliaria no hay nada que elegir: queda elegida.
  useEffect(() => {
    if (!via && tenantItems.length === 1) setVia(tenantItems[0]?.id)
  }, [via, tenantItems])
  const n = Number(minutes)
  const invalid = !Number.isInteger(n) || n < AI_ALERT_WINDOW_MIN || n > AI_ALERT_WINDOW_MAX
  const changed = config.data ? n !== config.data.windowMinutes : false
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!invalid) saveWindow.mutate(n)
  }
  return (
    <Card className="gap-5 p-5">
      <div className="grid gap-1">
        <h2 className="font-display font-semibold text-lg">Avisos cuando la IA falla</h2>
        <p className="text-muted-foreground text-sm">
          Si ningún modelo puede responder, al cliente no le llega nada y el equipo recibe una nota
          con el motivo y el número de mensajes sin responder. Llega un aviso por tipo de falla en
          cada ventana de tiempo y otro cuando la IA vuelve a funcionar. Cada inmobiliaria puede
          sumar los suyos en Configuración › Notificaciones.
        </p>
      </div>
      {/* Dos bloques alineados por ARRIBA: título, control y ayuda a la misma altura. */}
      <div className="grid gap-4 md:grid-cols-2 md:items-start">
        <form onSubmit={submit} noValidate className="grid gap-2">
          <Label htmlFor={minutesId}>Minutos entre avisos</Label>
          <div className="flex items-center gap-2">
            <Input
              id={minutesId}
              inputMode="numeric"
              className="w-24"
              value={minutes}
              aria-invalid={minutes && invalid ? true : undefined}
              aria-describedby={`${minutesId}-help`}
              onChange={(e) => setMinutes(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={invalid || !changed}
              loading={saveWindow.isPending}
            >
              Guardar
            </Button>
          </div>
          <p
            id={`${minutesId}-help`}
            className={cn(
              'text-xs',
              minutes && invalid ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {minutes && invalid
              ? `Escribe un número entre ${AI_ALERT_WINDOW_MIN} y ${AI_ALERT_WINDOW_MAX}.`
              : 'Un aviso por tipo de falla en cada ventana de tiempo.'}
          </p>
        </form>
        <FormField
          label="Línea de WhatsApp para las pruebas"
          description="Por esta línea salen las pruebas a celulares y grupos."
        >
          <Select value={via} onValueChange={setVia}>
            <SelectTrigger>
              <SelectValue placeholder="Elige la inmobiliaria cuya línea usar" />
            </SelectTrigger>
            <SelectContent>
              {tenantItems.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <TargetsManager scope="platform" viaTenantId={via ?? null} />
    </Card>
  )
}
