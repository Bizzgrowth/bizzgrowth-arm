import { ArrowBigUpDash } from 'lucide-react'

/** Aviso accesible de Bloq Mayús activado (se anuncia sin mover el foco). */
export function CapsLockHint({ active }: { active: boolean }) {
  if (!active) return null
  return (
    <p
      role="status"
      className="flex w-fit items-center gap-1.5 rounded-md bg-warning/15 px-2 py-1 font-medium text-warning-foreground text-xs dark:text-warning"
    >
      <ArrowBigUpDash className="size-3.5" aria-hidden="true" />
      Bloq Mayús está activado
    </p>
  )
}
