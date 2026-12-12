import {
  type AssistantMenusConfig,
  assistantMenusConfigSchema,
  type MenuConfigBlock,
  restoreMenuBlock,
} from '@inmobiliaria/contracts'
import { useMemo, useState } from 'react'

/*
 * Estado del formulario de «Mensajes»: borrador, errores EN VIVO con el mismo esquema que
 * valida la API (límites de Meta incluidos) y «Restaurar valores por defecto» por bloque.
 * Genérico por ruta (`menus.after_property.options.0.title`): los bloques futuros (plantillas del
 * copiloto, variantes individual/grupo) reutilizan `errorAt` y `restore` sin cambiar nada.
 */

export type FieldErrors = ReadonlyMap<string, string>

export function useMenusForm(saved: AssistantMenusConfig) {
  const [draft, setDraft] = useState<AssistantMenusConfig>(saved)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)

  const errors = useMemo<FieldErrors>(() => {
    const r = assistantMenusConfigSchema.safeParse(draft)
    const map = new Map<string, string>()
    if (r.success) return map
    for (const issue of r.error.issues) {
      const key = issue.path.join('.')
      if (!map.has(key)) map.set(key, issue.message)
    }
    return map
  }, [draft])

  return {
    draft,
    setDraft,
    dirty,
    errors,
    valid: errors.size === 0,
    /** Primer error en esa ruta o debajo de ella (para marcar un bloque). */
    errorAt: (path: string) => errors.get(path),
    blockHasErrors: (prefix: string) => [...errors.keys()].some((k) => k.startsWith(prefix)),
    restore: (block: MenuConfigBlock) => setDraft((d) => restoreMenuBlock(d, block)),
    reset: () => setDraft(saved),
  }
}

export type MenusForm = ReturnType<typeof useMenusForm>
