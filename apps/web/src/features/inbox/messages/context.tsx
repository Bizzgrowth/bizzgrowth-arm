import {
  GROUP_FEATURES,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type InboxMediaSettings,
  type Message,
  type MessagingFeature,
  type MessagingProvider,
  providerAllows,
} from '@inmobiliaria/contracts'
import { createContext, type ReactNode, useContext, useMemo } from 'react'

/*
 * Lo que las burbujas de la Bandeja necesitan saber: la vía de la conversación y lo que
 * permite (`MESSAGING_CAPABILITIES`), los ajustes de Configuración › Bandeja, quién mira (para
 * editar/borrar lo propio) y qué hacer al responder, editar, reenviar o abrir el visor.
 * Sin proveedor (p. ej. el historial dentro de la ficha del lead) las burbujas se ven igual pero
 * sin menú de acciones.
 */

export interface ViewerItem {
  kind: 'image' | 'video'
  src: string
  poster?: string | null
  thumb?: string | null
  aspect?: number | null
}

/** Ventanas de un mensaje (una sola instancia por hilo, la abre cualquier menú). */
export type MessageDialog =
  | { kind: 'info'; msg: Message }
  | { kind: 'history'; msg: Message }
  | { kind: 'delete'; msg: Message; scope: 'me' | 'everyone' }

/** Selección de varios mensajes (copiar, destacar, reenviar, ocultar). */
export interface Selection {
  ids: ReadonlySet<string>
  /** Los mensajes seleccionados (en el orden en que se eligieron). */
  items: Message[]
  toggle: (msg: Message) => void
  clear: () => void
}

export interface ThreadActions {
  conversationId: string
  provider: MessagingProvider | null
  /** Chat de un GRUPO (desde la Bandeja solo texto y citas, `GROUP_FEATURES`). */
  group?: boolean
  canWrite: boolean
  canModerate: boolean
  userId: string | null
  isAdmin: boolean
  settings: InboxMediaSettings
  onReply: (msg: Message) => void
  onEdit: (msg: Message) => void
  /** Reenviar uno o varios (selección múltiple). */
  onForward: (msg: Message | Message[]) => void
  openViewer: (items: ViewerItem[], index: number) => void
  openDialog: (d: MessageDialog) => void
  selection: Selection
}

const Ctx = createContext<ThreadActions | null>(null)

export function ThreadActionsProvider({
  value,
  children,
}: {
  value: ThreadActions
  children: ReactNode
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useThreadActions = () => useContext(Ctx)

/** Ajustes de la Bandeja (por defecto si no hay contexto). */
export const useInboxSettings = (): InboxMediaSettings =>
  useContext(Ctx)?.settings ?? INBOX_MEDIA_SETTINGS_DEFAULTS

/** `true` o la explicación de por qué no se permite (la vía o, en un grupo, `GROUP_FEATURES`). */
export function featureOf(
  ctx: Pick<ThreadActions, 'provider' | 'group'> | null,
  feature: MessagingFeature,
): true | string {
  if (ctx?.group) return GROUP_FEATURES[feature]
  return providerAllows(ctx?.provider ?? null, feature)
}

/** `true` o la explicación de por qué la vía no lo permite (para deshabilitar con tooltip). */
export function useFeature(feature: MessagingFeature): true | string {
  const ctx = useContext(Ctx)
  const provider = ctx?.provider ?? null
  const group = ctx?.group ?? false
  return useMemo(() => featureOf({ provider, group }, feature), [provider, group, feature])
}

/** Índice en el visor (fotos primero, luego videos) del elemento `i` de la lista mezclada. */
export function lightboxIndex(items: ViewerItem[], i: number): number {
  const target = items[i]
  if (!target) return 0
  const images = items.filter((x) => x.kind === 'image')
  if (target.kind === 'image') return images.indexOf(target)
  return images.length + items.filter((x) => x.kind === 'video').indexOf(target)
}
