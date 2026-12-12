import { SavedLinkButton } from '@/features/saved/saved-link'
import type { IslandProps } from '../island-names'

/** Isla `saved-link`: acceso a "Guardados" con el número de guardados de este navegador. */
export default function SavedLinkIsland({ overlay, compact }: IslandProps) {
  return <SavedLinkButton overlay={overlay === true} compact={compact === true} />
}
