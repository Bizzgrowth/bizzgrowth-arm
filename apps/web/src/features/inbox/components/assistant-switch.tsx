import type { InboxItem } from '@inmobiliaria/contracts'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { ResolveChatDialog } from '@/features/escalations/components/resolve-dialogs'
import { cn } from '@/lib/utils'
import { useReleaseConversation, useTakeConversation } from '../mutations'

/*
 * Interruptor "Asistente: encendido / apagado" del chat (unifica Tomar / Devolver):
 *  - apagar = tomar la conversación (la atiendes tú; el asistente no responde);
 *  - encender = devolverla al asistente (si el cliente escribe, entra al ciclo del Empleado IA).
 * Una conversación que atiende otra persona solo la puede tomar un admin (con confirmación).
 */

export function AssistantSwitch({ item }: { item: InboxItem }) {
  const session = useSession()
  const me = session?.user.id
  const isAdmin = session?.user.role === 'admin'
  const take = useTakeConversation()
  const release = useReleaseConversation()
  const [confirmForce, setConfirmForce] = useState(false)
  // Reactivar el Empleado IA en un chat con escalación abierta ofrece resolverla en el mismo paso.
  const { can } = usePermissions()
  const [offerResolve, setOfferResolve] = useState(false)
  const [resolving, setResolving] = useState(false)
  const id = useId()
  const on = !item.botPaused
  const takenByOther = !!item.takenBy && item.takenBy.id !== me
  const locked = takenByOther && !isAdmin
  const pending = take.isPending || release.isPending

  const toggle = (next: boolean) => {
    if (next) {
      if (item.escalated && can('escalations:manage')) setOfferResolve(true)
      else release.mutate({ id: item.conversationId })
    } else if (takenByOther) setConfirmForce(true)
    else take.mutate({ id: item.conversationId })
  }
  const hint = locked
    ? `La atiende ${item.takenBy?.name ?? 'otra persona'}`
    : on
      ? 'El Empleado IA responde. Apágalo para atender tú.'
      : 'Apagado: respondes tú. Enciéndelo para que el Empleado IA atienda.'

  return (
    <>
      <SimpleTooltip label={hint}>
        <label
          htmlFor={id}
          className={cn(
            'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-2.5 text-xs transition-colors duration-150',
            on ? 'border-success/30 bg-success/8' : 'border-border bg-card',
            locked && 'cursor-not-allowed opacity-70',
          )}
        >
          <EmployeeIaIcon className="size-4 shrink-0 sm:hidden" aria-hidden="true" />
          <span className="font-medium max-sm:sr-only">Empleado IA</span>
          <Switch
            id={id}
            checked={on}
            disabled={pending || locked}
            onCheckedChange={toggle}
            aria-label={on ? 'Empleado IA encendido' : 'Empleado IA apagado'}
          />
          <span className={cn('max-2xl:sr-only', on ? 'text-success' : 'text-muted-foreground')}>
            {on ? 'Encendido' : 'Apagado'}
          </span>
        </label>
      </SimpleTooltip>
      <Dialog open={offerResolve} onOpenChange={setOfferResolve}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Este chat tiene una escalación abierta</DialogTitle>
            <DialogDescription>
              Si solo reactivas el Empleado IA, la escalación sigue abierta en Escalaciones.
              ¿Quieres marcarla como resuelta en el mismo paso?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              loading={release.isPending}
              onClick={() =>
                release.mutate(
                  { id: item.conversationId },
                  { onSettled: () => setOfferResolve(false) },
                )
              }
            >
              Solo reactivar
            </Button>
            <Button
              onClick={() => {
                setOfferResolve(false)
                setResolving(true)
              }}
            >
              Resolver y reactivar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {resolving && (
        <ResolveChatDialog
          leadId={item.lead.id}
          conversationId={item.conversationId}
          botPaused
          open
          onOpenChange={setResolving}
        />
      )}
      <ConfirmDialog
        open={confirmForce}
        onOpenChange={setConfirmForce}
        title="Tomar una conversación ajena"
        description={`La atiende ${item.takenBy?.name ?? 'otra persona'}. Si la tomas, pasará a tu nombre.`}
        confirmLabel="Tomarla"
        loading={take.isPending}
        onConfirm={() =>
          take.mutate(
            { id: item.conversationId, force: true },
            { onSettled: () => setConfirmForce(false) },
          )
        }
      />
    </>
  )
}
