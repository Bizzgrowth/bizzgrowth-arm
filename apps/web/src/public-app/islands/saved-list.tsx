import { SavedList } from '@/features/saved/saved-list'
import { MotionProvider } from '@/motion/motion-provider'

/** Isla `saved-list`: los guardados de este navegador, validados con la API. */
export default function SavedListIsland() {
  return (
    <MotionProvider>
      <SavedList />
    </MotionProvider>
  )
}
