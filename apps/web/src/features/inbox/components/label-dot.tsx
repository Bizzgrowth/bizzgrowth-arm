import { cn } from '@/lib/utils'

/*
 * Color de una etiqueta de chat. Los tonos usan los tokens del tema (`primary`, `success`,
 * `warning`, `destructive`…) o una paleta OKLCH fija que se lee igual en claro y oscuro.
 */

export const LABEL_COLOR_NAMES: Record<string, string> = {
  blue: 'Azul',
  green: 'Verde',
  amber: 'Ámbar',
  red: 'Rojo',
  violet: 'Violeta',
  pink: 'Rosa',
  teal: 'Turquesa',
  slate: 'Gris',
}

const BG: Record<string, string> = {
  blue: 'oklch(0.62 0.15 255)',
  green: 'oklch(0.64 0.14 155)',
  amber: 'oklch(0.76 0.15 75)',
  red: 'oklch(0.62 0.2 25)',
  violet: 'oklch(0.6 0.17 295)',
  pink: 'oklch(0.67 0.17 350)',
  teal: 'oklch(0.66 0.11 195)',
  slate: 'oklch(0.6 0.02 260)',
}

export const labelColor = (color: string) => BG[color] ?? BG.slate ?? 'gray'

export function LabelDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('size-2.5 shrink-0 rounded-full', className)}
      style={{ background: labelColor(color) }}
    />
  )
}
