import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { Switch } from '@/components/ui/switch'
import { tenantQuery } from '@/features/settings/queries'
import { useToggleBot } from '@/features/settings/use-tenant-mutations'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

/**
 * «Asistente activo» (`settings.bot_enabled`): apagado, nadie recibe respuestas automáticas y el
 * equipo atiende todo. Es un dato de la empresa (inmediato, no se versiona).
 */
export function BotSwitch() {
  const id = useId()
  // El asesor también entra al módulo (Conocimiento): ve el estado, sin poder cambiarlo.
  const canManage = useContractPermission()('settings:manage')
  const tenant = useQuery(tenantQuery)
  const toggle = useToggleBot()
  const enabled = tenant.data?.settings.bot_enabled ?? true
  return (
    <div
      className={cn(
        'flex h-10 items-center gap-2.5 rounded-xl border px-3 transition-colors duration-300',
        enabled ? 'border-success/35 bg-success/8' : 'bg-muted/50',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-2 rounded-full',
          enabled ? 'animate-pulse bg-success' : 'bg-muted-foreground/50',
        )}
      />
      <label htmlFor={id} className="whitespace-nowrap font-medium text-sm">
        {enabled ? 'Respondiendo' : 'En pausa'}
      </label>
      <Switch
        id={id}
        aria-label="Empleado IA activo"
        checked={enabled}
        disabled={!canManage || tenant.isPending || toggle.isPending}
        onCheckedChange={(v) =>
          toggle.mutate(v, {
            onSuccess: () =>
              toast.success(v ? 'Empleado IA activado' : 'Empleado IA en pausa', {
                description: v ? undefined : 'Tu equipo atiende todos los mensajes.',
              }),
          })
        }
      />
    </div>
  )
}
