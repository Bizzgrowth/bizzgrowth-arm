import type { CopilotActionKind, CopilotQueryKind } from '@inmobiliaria/contracts'
import type { PipelineDeps } from '../../messaging/pipeline/shared'
import type { ResolvedChannel } from '../../whatsapp/channels'
import type { CopilotRefs } from '../context'
import type { CopilotErrorCode } from '../errors'
import type { CopilotChat, MemberRow } from '../gate'
import type { CopilotScope } from '../scope'
import type { MediaRef } from '../store'

/*
 * REGISTRO DE ACCIONES DEL COPILOTO. Cada acción declara:
 *   - `kind` (contracts `COPILOT_ACTION_KINDS`) y lo que la IA lee de ella (`description`, `params`);
 *   - el NIVEL que exige: toda escritura pide «consultar y hacer cambios» (`can_edit`); `needsUser`
 *     = además una persona vinculada a un usuario ACTIVO del equipo (tomar un chat, escalaciones);
 *   - `prepare`: de los parámetros de la IA (referencias P1, L1…) a un payload con ids, validado con
 *     los esquemas del panel, más el resumen para confirmar; o una pregunta/negativa;
 *   - `execute`: llama al MISMO servicio del panel con el Scope del copiloto (RLS, auditoría «desde
 *     WhatsApp por <persona>», outbox) y devuelve la línea del resultado.
 * Para sumar un módulo del CRM (citas, leads…) se agrega su `kind` en contracts y su definición en
 * `registry.ts`: el pipeline, la confirmación y el panel no cambian.
 */

export type CopilotDeps = PipelineDeps

export interface ActionCtx {
  deps: CopilotDeps
  scope: CopilotScope
  member: MemberRow
  refs: CopilotRefs
  channel: ResolvedChannel
  chat: CopilotChat
  timezone: string
  now: Date
  /** Fotos que llegaron con el pedido (o en el álbum de los minutos anteriores). */
  media: MediaRef[]
  /** Auditoría 2 (H-CARRERA): id del mensaje de WhatsApp que originó el turno. */
  requestId?: string | null
  /**
   * (campaña B12): lo que dijo la persona en este turno (mensaje, citado, su hilo reciente y la
   * propuesta pendiente), para comprobar EN EL SERVIDOR que nombró el apartamento antes de proponer
   * un cambio sobre él (property-guard.ts). Sin definir = no se comprueba (p. ej. al elegir opción).
   */
  said?: string
  /**
   * SOLO el mensaje de la persona en este turno (sin citado ni historial): de ahí sale el
   * periodo que nombró («hoy», «ayer»…) para la red de seguridad de las consultas (period.ts).
   */
  asked?: string
  /** a dónde se responde (vistas previas e imágenes) y el mensaje citado (vista previa). */
  replyTo?: string
  quotedId?: string | null
  /** el pedido de ESTE turno (sin el historial), para la política de las imágenes. */
  text?: string
  /**
   * Lo que la IA dijo junto a la consulta («Va, le subo el contraste»): las vistas previas lo
   * llevan en su pie para que todo llegue en UN mensaje (antes: imagen + texto repetido).
   */
  intro?: string | null
}

/** Operación lista para confirmar (lo que se guarda en `copilot_actions.payload.ops`). */
export interface PreparedOp {
  kind: CopilotActionKind
  payload: Record<string, unknown>
  /** Líneas del resumen (antes → después, ficha, destinatario y texto…). */
  summary: string[]
}

/**
 * Varias opciones posibles (p. ej. propietarios con el mismo nombre): la persona elige con el
 * número en el mismo hilo y la acción se vuelve a preparar con `params[param] = options[n].id`.
 */
export interface PreparedChoice {
  action: string
  params: Record<string, unknown>
  options: { id: string; label: string }[]
  param: string
}

export type Prepared =
  | { ok: true; op: PreparedOp }
  | {
      ok: false
      reply: string
      code: CopilotErrorCode
      choice?: PreparedChoice
      /**
       * (campaña B11): lo pedido YA está así (p. ej. «no perdón, 394» y el precio ya es 394).
       * Si es una corrección de la propuesta pendiente, esa propuesta se descarta (confirm.ts).
       */
      noChange?: boolean
    }

export interface ActionDef {
  kind: CopilotActionKind
  needsUser?: boolean
  /** no se le ofrece a la IA (la propone el servidor, p. ej. «¿te mando todas las fotos?»). */
  internal?: boolean
  /** no cambia nada (solo pide el SÍ por ser muchas): basta el nivel «Solo consultar». */
  readOnly?: boolean
  description: string
  params: string
  prepare(ctx: ActionCtx, params: Record<string, unknown>): Promise<Prepared>
  execute(ctx: ActionCtx, payload: Record<string, unknown>): Promise<string>
}

/*
 * CONSULTAS del registro (`COPILOT_QUERY_KINDS`): se responden al momento, sin propuesta ni
 * SÍ, leyendo con el MISMO servicio del panel y la RLS de la inmobiliaria. `level: 'edit'` = solo
 * con «Consultar y hacer cambios» (datos personales, Ley 1581). El texto lo arma el SERVIDOR (no
 * vuelve a la IA); `log` = lo que queda en la bitácora del chat (sin datos personales: es lo que la
 * IA lee como historial en los turnos siguientes).
 */
export type QueryResult =
  | {
      ok: true
      text: string
      log?: string /** El pie de una imagen ya dijo la introducción. */
      usedIntro?: boolean
    }
  | { ok: false; reply: string; code: CopilotErrorCode }

export interface QueryDef {
  kind: CopilotQueryKind
  level: 'query' | 'edit'
  description: string
  params: string
  run(ctx: ActionCtx, params: Record<string, unknown>): Promise<QueryResult>
}

/** Negativa o pregunta para la persona, con su código para el monitor (errors.ts). */
export const refuse = (reply: string, code: CopilotErrorCode = 'validation'): Prepared => ({
  ok: false,
  reply,
  code,
})
export const str = (v: unknown, max = 3000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
