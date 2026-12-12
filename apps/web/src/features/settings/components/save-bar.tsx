import { AnimatePresence, m } from 'motion/react'
import { Button } from '@/components/ui/button'
import { assistantClearanceRef } from '@/features/assistant/clearance'
import { ease } from '@/motion/presets'

/**
 * Barra flotante "Cambios sin guardar" que aparece (desde abajo) cuando el formulario cambia.
 * Pegada al fondo del área visible mientras se edita.
 */
export function SaveBar({
  visible,
  saving,
  onDiscard,
  label = 'Tienes cambios sin guardar',
}: {
  visible: boolean
  saving: boolean
  onDiscard: () => void
  label?: string
}) {
  return (
    <AnimatePresence>
      {visible && (
        <m.div
          ref={assistantClearanceRef}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.35, ease: ease.outExpo } }}
          exit={{ opacity: 0, y: 16, transition: { duration: 0.15 } }}
          className="sticky bottom-4 z-10 mx-auto flex w-full max-w-xl items-center justify-between gap-3 rounded-2xl border bg-popover/95 px-4 py-3 shadow-xl backdrop-blur"
          role="region"
          aria-label="Guardar cambios"
        >
          <span className="flex items-center gap-2 font-medium text-sm">
            <span className="size-2 animate-pulse rounded-full bg-warning" aria-hidden="true" />
            {label}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onDiscard} disabled={saving}>
              Descartar
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              Guardar cambios
            </Button>
          </div>
        </m.div>
      )}
    </AnimatePresence>
  )
}
