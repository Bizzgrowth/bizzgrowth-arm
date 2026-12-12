import { Keyboard } from 'lucide-react'
import { Fragment, useSyncExternalStore } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { SHORTCUT_GROUPS } from './shortcuts'

// Estado global mínimo: el diálogo se abre desde el menú de cuenta, la paleta o con "?".
let open = false
const listeners = new Set<() => void>()
const emit = () => {
  for (const l of listeners) l()
}
export function setShortcutsOpen(next: boolean) {
  open = next
  emit()
}
function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Diálogo con los atajos de teclado (se monta una vez en el layout autenticado). */
export function ShortcutsDialog() {
  const isOpen = useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  )
  return (
    <Dialog open={isOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent className="max-w-md gap-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
              <Keyboard className="size-4" aria-hidden="true" />
            </span>
            Atajos de teclado
          </DialogTitle>
          <DialogDescription>Muévete por Bizzgrowth ARM sin soltar el teclado.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="grid gap-1.5">
              <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wider">
                {group.title}
              </h3>
              <dl className="grid divide-y rounded-xl border bg-card">
                {group.items.map((s) => (
                  <div
                    key={s.label}
                    className="flex items-center justify-between gap-4 px-3.5 py-2.5"
                  >
                    <dt className="text-sm">{s.label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {s.keys.map((k, i) => (
                        <Fragment key={k}>
                          {i > 0 && s.alternatives && (
                            <span className="px-0.5 text-muted-foreground text-xs">/</span>
                          )}
                          <Kbd className="h-6 min-w-6 px-1.5 text-xs">{k}</Kbd>
                        </Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
