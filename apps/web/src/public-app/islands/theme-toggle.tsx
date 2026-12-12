import { ThemeToggleButton } from '@/features/public/public-theme-toggle'
import type { IslandProps } from '../island-names'

/** Isla `theme-toggle`: el botón claro/oscuro de la cabecera. */
export default function ThemeToggleIsland({ className }: IslandProps) {
  return <ThemeToggleButton className={typeof className === 'string' ? className : undefined} />
}
