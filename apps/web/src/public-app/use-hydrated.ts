import { useSyncExternalStore } from 'react'

const noop = () => () => {}

/**
 * `false` mientras React HIDRATA una isla (y en el HTML del build) y `true` justo después. Las
 * islas con datos lo usan para que su primer render sea el del HTML estático (esqueletos) aunque
 * la caché ya tenga los datos (otra isla los pidió antes): si no, la hidratación no coincidiría.
 * En un render normal (sin HTML previo) es `true` desde el principio.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  )
}
