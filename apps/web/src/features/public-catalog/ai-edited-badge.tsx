import { Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Aviso «Foto editada con IA» sobre una foto de la ficha pública. Solo aparece si la
 * inmobiliaria lo activó: la API manda `aiEdited: true` únicamente en ese caso. Discreto y legible
 * sobre cualquier foto (vidrio oscuro), sin tapar el contenido.
 */

export const AI_EDITED_LABEL = 'Foto editada con IA'

export function AiEditedBadge({ compact, className }: { compact?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/50 font-medium text-white ring-1 ring-white/15 backdrop-blur-md',
        compact ? 'px-2 py-0.5 text-[0.625rem]' : 'px-2.5 py-1 text-[0.6875rem] tracking-wide',
        className,
      )}
    >
      <Sparkles className={compact ? 'size-2.5' : 'size-3'} aria-hidden="true" />
      {compact ? 'Editada con IA' : AI_EDITED_LABEL}
    </span>
  )
}

/** URL → aviso para el visor (solo las fotos editadas con IA). */
export function aiEditedNotices(edited: ReadonlySet<string>): Record<string, string> {
  return Object.fromEntries([...edited].map((u) => [u, AI_EDITED_LABEL]))
}
