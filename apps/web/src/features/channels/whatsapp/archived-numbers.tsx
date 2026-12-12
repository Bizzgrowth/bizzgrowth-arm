import type { WhatsappNumber } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Archive, ChevronDown, QrCode } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId, useState } from 'react'
import { formatDate, formatPhone } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { TabSkeleton } from '@/features/settings/components/settings-section'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import { numbersQuery } from './api'

/**
 * Bandejas ARCHIVADAS (se "borraron" con historial): aparte, plegadas, solo se cargan al abrir.
 * Sus conversaciones y clientes siguen en el panel; conectar otra vez el mismo número la reactiva
 * con todo (mismo id).
 */
export function ArchivedNumbers({
  canManage,
  qrAvailable,
  onReconnect,
}: {
  canManage: boolean
  qrAvailable: boolean
  onReconnect: (n: WhatsappNumber) => void
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const query = useQuery({ ...numbersQuery(true), enabled: open })

  return (
    <div className="grid gap-3">
      <Button
        variant="ghost"
        size="sm"
        className="justify-self-start text-muted-foreground"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <Archive />
        Bandejas archivadas
        <ChevronDown className={cn('transition-transform duration-200', open && 'rotate-180')} />
      </Button>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            id={id}
            initial={{ opacity: 0, height: 0 }}
            animate={{
              opacity: 1,
              height: 'auto',
              transition: { duration: 0.28, ease: ease.outExpo },
            }}
            exit={{ opacity: 0, height: 0, transition: { duration: 0.18 } }}
            className="overflow-hidden"
          >
            {query.isPending ? (
              <TabSkeleton rows={1} bare />
            ) : query.isError ? (
              <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
            ) : query.data.items.length === 0 ? (
              <p className="rounded-xl border border-dashed px-3.5 py-3 text-muted-foreground text-sm">
                No tienes bandejas archivadas.
              </p>
            ) : (
              <ul className="grid gap-2" aria-label="Bandejas archivadas">
                {query.data.items.map((n) => {
                  const entries = tidyEntries([
                    canManage && {
                      type: 'item',
                      id: 'reactivate',
                      icon: <QrCode />,
                      label: 'Reactivar por QR',
                      disabled: !qrAvailable,
                      onSelect: () => onReconnect(n),
                    },
                  ])
                  return (
                    <ActionContextMenu key={n.id} entries={entries}>
                      <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-muted/25 px-3.5 py-3">
                        <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
                          <p className="truncate font-medium text-sm">
                            {n.name}
                            {n.phoneE164 && (
                              <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                                {formatPhone(n.phoneE164)}
                              </span>
                            )}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            Archivada{n.archivedAt ? ` el ${formatDate(n.archivedAt)}` : ''}. Sus
                            conversaciones y clientes se conservan.
                          </p>
                        </div>
                        <RowActionsMenu entries={entries} label={`Acciones de ${n.name}`} />
                      </li>
                    </ActionContextMenu>
                  )
                })}
              </ul>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  )
}
