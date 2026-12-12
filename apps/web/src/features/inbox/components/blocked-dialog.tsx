import { isRedacted } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Ban, ShieldCheck } from 'lucide-react'
import { formatPhone, formatRelative } from '@/components/shared/formatters'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { usePermissions } from '@/features/auth/use-permissions'
import { blockedQuery, useUnblockById } from '../tools-api'

/*
 * Contactos bloqueados de una línea, desde Configuración › Canales: quién, cuándo, por
 * quién y si quedó también en WhatsApp; desbloquear lo hace quien responde chats.
 */
export default function BlockedDialog({
  open,
  onOpenChange,
  numberId,
  title,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  numberId?: string
  title: string
}) {
  const list = useQuery({ ...blockedQuery(numberId), enabled: open })
  const unblock = useUnblockById()
  const { can } = usePermissions()
  const items = list.data ?? []
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description="No llegan a la bandeja ni al Empleado IA. Desbloquéalos para volver a atenderlos."
      className="sm:max-w-lg"
    >
      {items.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title={list.isPending ? 'Cargando…' : 'No hay contactos bloqueados'}
        />
      ) : (
        <ul className="grid gap-2" data-blocked-list>
          {items.map((b) => (
            <li
              key={b.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-3 py-2.5"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                <Ban className="size-4" aria-hidden="true" />
              </span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="truncate font-medium text-sm">
                  {b.name ??
                    (b.phone && !isRedacted(b.phone)
                      ? formatPhone(b.phone)
                      : (b.phone ?? 'Contacto'))}
                </p>
                <p className="text-muted-foreground text-xs">
                  {formatRelative(b.blockedAt)}
                  {b.blockedByName ? ` · ${b.blockedByName}` : ''}
                  {b.providerSynced ? ' · también en WhatsApp' : ' · solo en el CRM'}
                </p>
                {b.reason && <p className="truncate text-muted-foreground text-xs">«{b.reason}»</p>}
              </div>
              <span className="flex gap-1.5">
                {b.conversationId && (
                  <Button asChild variant="ghost" size="sm">
                    <Link to="/bandeja" search={{ c: b.conversationId }}>
                      Ver chat
                    </Link>
                  </Button>
                )}
                {can('conversations:write') && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={unblock.isPending}
                    onClick={() => unblock.mutate(b.id)}
                  >
                    Desbloquear
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </ResponsiveDialog>
  )
}
