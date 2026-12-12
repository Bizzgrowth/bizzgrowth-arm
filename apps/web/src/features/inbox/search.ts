/*
 * Estado de la bandeja en la URL (`/bandeja?c=&f=&channel=&numberId=&q=&status=&label=&v=&cp=&g=`)
 * SIN Zod ni el barril de contracts: va en el bundle inicial por `validateSearch`. Valores desconocidos se
 * descartan. `c` = conversación abierta (en móvil, la pantalla del chat).
 */

// También archivados (por mí) y contactos bloqueados. «Sin respuesta» = contactos a
// los que el equipo escribió primero y aún no responden (todavía no son leads).
export const INBOX_FILTERS = [
  'unread',
  'mine',
  'contacts',
  'escalated',
  'paused',
  'archived',
  'blocked',
  // El Empleado IA dejó de atenderlas por spam (con «No es spam» para reactivarlas).
  'spam',
] as const
export type InboxFilter = (typeof INBOX_FILTERS)[number]
export const INBOX_CHANNELS = ['whatsapp', 'instagram', 'messenger'] as const
export type InboxChannel = (typeof INBOX_CHANNELS)[number]

export interface InboxSearch {
  c?: string
  f?: InboxFilter
  channel?: InboxChannel
  numberId?: string
  q?: string
  /** Sin valor = todas (también las cerradas por inactividad). */
  status?: 'open' | 'closed'
  /** Etiqueta. */
  label?: string
  /**
   * Vista «Copiloto» (solo administradores; la página lo comprueba con el permiso).
   * Vista «Grupos» (grupos de WhatsApp de la línea, si la inmobiliaria los muestra).
   */
  v?: 'copilot' | 'groups'
  /** Chat del copiloto abierto (id del grupo o `directo:<persona>`). */
  cp?: string
  /** Chat de GRUPO abierto (su conversación). */
  g?: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined
const uuid = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : undefined)
const CHAT_RE = /^[\w@.:+-]{3,120}$/

export function validateInboxSearch(search: Record<string, unknown>): InboxSearch {
  const q =
    typeof search.q === 'string' && search.q.trim() ? search.q.trim().slice(0, 120) : undefined
  const out: InboxSearch = {
    c: uuid(search.c),
    f: pick(INBOX_FILTERS, search.f),
    channel: pick(INBOX_CHANNELS, search.channel),
    numberId: uuid(search.numberId),
    q,
    status: search.status === 'closed' || search.status === 'open' ? search.status : undefined,
    label: uuid(search.label),
    v: search.v === 'copilot' || search.v === 'groups' ? search.v : undefined,
    cp:
      search.v === 'copilot' && typeof search.cp === 'string' && CHAT_RE.test(search.cp)
        ? search.cp
        : undefined,
    g: search.v === 'groups' ? uuid(search.g) : undefined,
  }
  for (const k of Object.keys(out) as (keyof InboxSearch)[]) {
    if (out[k] === undefined) delete out[k]
  }
  return out
}
