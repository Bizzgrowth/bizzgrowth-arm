import type { PropertyListItem } from '@inmobiliaria/contracts'
import { createElement, useEffect, useRef } from 'react'
import { useSession } from '@/features/auth/session'

/*
 * P-1 / AVISO «DESDE TU ÚLTIMA VISITA A PROPIEDADES». Compara dos contadores de la lista
 * con la foto que este usuario dejó la vez anterior que abrió Propiedades en este navegador:
 *  - `viewCount`: visitas a la ficha en el PORTAL público (la API ya descarta bots, rastreadores,
 *    recargas de la misma IP y al equipo con sesión del panel);
 *  - `assistantShownCount`: clientes a los que el ASISTENTE de WhatsApp les mostró el inmueble.
 * Antes eran un solo número («3 vistas nuevas») y una prueba propia por WhatsApp parecía un error.
 */

/**
 * La foto es POR USUARIO y tenant: dos personas en el mismo navegador, o una con cuentas en dos
 * inmobiliarias, no comparten el aviso.
 */
export const viewsStoreKey = (tenantId: string, userId: string) =>
  `inmo-property-views:${tenantId}:${userId}`

/** Foto por inmueble: visitas del portal (`v`) y clientes a los que lo mostró el asistente (`s`). */
type Counts = { v: number; s: number }
type Item = Pick<PropertyListItem, 'id' | 'title' | 'viewCount' | 'assistantShownCount'>

/** Lee la foto; la versión anterior guardaba solo un número (las visitas) por inmueble. */
function readSnapshot(storeKey: string): Record<string, Counts | number> | null {
  try {
    const raw = localStorage.getItem(storeKey)
    return raw ? (JSON.parse(raw) as Record<string, Counts | number>) : null
  } catch {
    return null
  }
}

function writeSnapshot(storeKey: string, snapshot: Record<string, Counts | number>) {
  try {
    localStorage.setItem(storeKey, JSON.stringify(snapshot))
  } catch {
    // sin almacenamiento: solo se pierde el aviso
  }
}

interface Change {
  title: string
  delta: number
}

/** Novedades frente a la foto guardada (función pura, testeable). */
export function diffViews(items: Item[], snapshot: Record<string, Counts | number>) {
  const portal: Change[] = []
  const assistant: Change[] = []
  for (const p of items) {
    const prev = snapshot[p.id]
    if (prev === undefined) continue
    // Foto vieja (solo visitas): lo del asistente arranca desde hoy, sin aviso.
    const before: Counts = typeof prev === 'number' ? { v: prev, s: p.assistantShownCount } : prev
    if (p.viewCount > before.v) portal.push({ title: p.title, delta: p.viewCount - before.v })
    if (p.assistantShownCount > before.s)
      assistant.push({ title: p.title, delta: p.assistantShownCount - before.s })
  }
  const byDelta = (a: Change, b: Change) => b.delta - a.delta
  const sum = (list: Change[]) => list.reduce((s, c) => s + c.delta, 0)
  portal.sort(byDelta)
  assistant.sort(byDelta)
  return {
    portal: { total: sum(portal), changed: portal },
    assistant: { total: sum(assistant), changed: assistant },
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Hasta dos títulos (con su detalle) y «y N más». */
function topTitles(changed: Change[], detail: (delta: number) => string): string {
  const shown = changed.slice(0, 2).map((c) => `“${c.title}” (${detail(c.delta)})`)
  const rest = changed.length - shown.length
  return rest > 0 ? `${shown.join(', ')} y ${rest} más` : shown.join(', ')
}

/** Líneas del aviso (función pura): una por fuente, solo las que tuvieron novedades. */
export function activityLines(diff: ReturnType<typeof diffViews>): string[] {
  const lines: string[] = []
  const { portal, assistant } = diff
  if (portal.total > 0) {
    const titles = topTitles(portal.changed, (d) => `+${d}`)
    lines.push(`Portal: ${plural(portal.total, 'visita nueva', 'visitas nuevas')} — ${titles}`)
  }
  if (assistant.total > 0) {
    const n = assistant.changed.length
    const titles = topTitles(assistant.changed, (d) => plural(d, 'cliente', 'clientes'))
    lines.push(
      `WhatsApp: el Empleado IA mostró ${plural(n, 'inmueble', 'inmuebles')} a clientes — ${titles}`,
    )
  }
  return lines
}

/** Id fijo del aviso: aunque el efecto corriera dos veces, sonner muestra uno solo. */
export const NEW_VIEWS_TOAST_ID = 'properties-new-activity'

/**
 * Al entrar a Propiedades avisa las novedades de los inmuebles visibles desde la última vez que
 * ESTE usuario abrió Propiedades en este navegador. Una sola vez por montaje (la foto se guarda
 * antes de avisar: recargar no repite el mismo aviso).
 */
export function useNewViewsToast(items: PropertyListItem[] | undefined) {
  const done = useRef(false)
  const session = useSession()
  const storeKey = session ? viewsStoreKey(session.tenant.id, session.user.id) : null
  useEffect(() => {
    if (!storeKey || !items || items.length === 0 || done.current) return
    done.current = true
    const snapshot = readSnapshot(storeKey)
    // Los inmuebles que no están en esta página conservan su foto (vieja o nueva) tal cual.
    const next: Record<string, Counts | number> = { ...(snapshot ?? {}) }
    for (const p of items) next[p.id] = { v: p.viewCount, s: p.assistantShownCount }
    writeSnapshot(storeKey, next)
    if (!snapshot) return
    const lines = activityLines(diffViews(items, snapshot))
    if (lines.length === 0) return
    // Una línea por fuente con su rótulo resaltado («Portal», «WhatsApp») para leerlo de un vistazo.
    const description = createElement(
      'div',
      { className: 'mt-0.5 space-y-1' },
      ...lines.map((line) => {
        const cut = line.indexOf(': ')
        return createElement(
          'p',
          { key: line },
          createElement('span', { className: 'font-semibold' }, line.slice(0, cut + 1)),
          line.slice(cut + 1),
        )
      }),
    )
    void import('@/lib/toast').then(({ toast }) =>
      toast.info('Desde tu última visita a Propiedades', {
        id: NEW_VIEWS_TOAST_ID,
        description,
        duration: 8000,
      }),
    )
  }, [items, storeKey])
}
