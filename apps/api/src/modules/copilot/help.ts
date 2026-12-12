import {
  COPILOT_PROPOSAL_MINUTES,
  type CopilotActionKind,
  type CopilotQueryKind,
} from '@inmobiliaria/contracts'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import type { ResolvedChannel } from '../whatsapp/channels'
import { allowedActions, allowedQueries, COPILOT_ACTIONS } from './actions/registry'
import {
  type FeatureState,
  imagesHelpLine,
  loadFeatureState,
  teamSendHelpLine,
  videosHelpLine,
  webHelpLine,
} from './features'
import type { CopilotChat, MemberRow } from './gate'
import { type CopilotScope, copilotScope } from './scope'
import { quoteOf, recordIn, replyInChat } from './store'

/*
 * AYUDA SIN IA: «ayuda», «menú», «qué puedes hacer»… de una persona autorizada → respuesta
 * fija según su nivel, con ejemplos concretos. Los ejemplos salen del REGISTRO de acciones y
 * consultas (`actions/registry.ts`): solo se muestran las que existen y esa persona puede pedir
 * (nada de capacidades inventadas). También es el remate del «Listo, ya te reconozco» del código
 * de vinculación (pairing-redeem.ts).
 * escaneable. Antes eran ~27 ejemplos seguidos; ahora agrupada por tema, con 1 consulta y 1
 * cambio por tema, y al final «Pídeme lo que necesites en tus palabras».
 */

const strip = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/@\d{5,25}\b/g, ' ')
    .replace(/[¿¡?!.,;:*_~​-‏⁠﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const HELP_PHRASES = new Set([
  'ayuda',
  'ayudame',
  'necesito ayuda',
  'help',
  'menu',
  'el menu',
  'opciones',
  'comandos',
  'instrucciones',
  'que puedes hacer',
  'que sabes hacer',
  'que haces',
  'que puedo pedirte',
  'que te puedo pedir',
  'como funcionas',
  'como funciona',
  'como te uso',
  'para que sirves',
])

/** ¿El mensaje (sin la mención a la línea) es un pedido de ayuda? Solo frases cortas exactas. */
export function isHelpRequest(text: string | null | undefined): boolean {
  const t = strip(text ?? '').replace(/^(hola|buenas|buenos dias|buenas tardes) /, '')
  return HELP_PHRASES.has(t) || HELP_PHRASES.has(t.replace(/ copiloto$/, ''))
}

interface Topic {
  title: string
  /** Consulta del tema: siempre (datos del contexto) o solo si esa consulta está permitida. */
  query: { text: string; kind?: CopilotQueryKind }
  /** Cambios del tema en orden de preferencia: se muestra el primero que la persona puede pedir. */
  changes: Partial<Record<CopilotActionKind, string>>
}

const TOPICS: Topic[] = [
  {
    title: '🏠 *Apartamentos y fotos*',
    query: { text: '«¿qué tiene el 101?» (con el enlace de la publicación)' },
    changes: {
      edit_property: '«cambia las habitaciones del 101 a 2»',
      add_photos: 'manda las fotos y escribe «fotos nuevas del 406»',
      create_property: '«publica un apartamento nuevo: 2 habitaciones en Chía»',
    },
  },
  {
    title: '📅 *Citas*',
    query: { text: '«¿qué citas hay mañana?»', kind: 'list_appointments' },
    changes: {
      create_appointment: '«agéndale a Daniel visita al 406 el jueves a las 10»',
      reschedule_appointment: '«pasa la cita de Daniel al viernes a las 3»',
      complete_appointment: '«la visita de Daniel ya se hizo, le gustó»',
    },
  },
  {
    title: '💬 *Clientes y chats*',
    query: { text: '«¿quién está atendiendo a Daniel?»' },
    changes: {
      send_message: '«dile a Daniel que la visita queda a las 3»',
      pause_bot: '«apágate con Daniel, lo atiendo yo»',
      resume_bot: '«vuelve a atender a Daniel»',
    },
  },
  {
    title: '📈 *Leads*',
    query: { text: '«¿qué clientes tenemos y en qué estado van?»', kind: 'list_leads' },
    changes: {
      set_lead_status: '«Daniel ya está en negociación»',
      add_lead_note: '«anota en Daniel: quiere parqueadero doble»',
      create_lead: '«registra a Pedro Gómez, 300 123 4567, le interesa el 406»',
    },
  },
  {
    // clientes con su estado (tablero de Leads) y las cifras del Dashboard.
    title: '📊 *Estadísticas*',
    query: { text: '«¿cómo vamos?» o «¿qué apartamento tiene más interés?»', kind: 'stats' },
    changes: {},
  },
  {
    title: '👤 *Propietarios*',
    query: { text: '«¿cuál es el celular del propietario del 101?»', kind: 'owner_details' },
    changes: {
      set_owner: '«el propietario del 101 es Carlos Pérez»',
      edit_owner: '«actualiza el celular de Carlos Pérez»',
    },
  },
  {
    // fotos que el Empleado IA envía a los clientes y la configuración (C9).
    title: '⚙️ *Empleado IA y configuración*',
    query: {
      text: '«¿qué fotos le manda la IA a los clientes del 101?»',
      kind: 'assistant_photos',
    },
    changes: {
      set_assistant_photos: '«que a los clientes del 101 les mande solo la 1, 3 y 7»',
      update_assistant: '«que el Empleado IA trate de usted a los clientes»',
      update_settings: '«abrimos de 8 a 6 de lunes a sábado»',
    },
  },
  {
    title: '🕘 *Historial*',
    query: { text: '«¿qué cambios le hicimos al 101 esta semana?»', kind: 'change_history' },
    changes: {},
  },
]

/** Texto de ayuda para ESTA persona (su nivel, si está vinculada y si es un grupo). */
export function helpText(
  member: MemberRow,
  o: { group: boolean; scope: CopilotScope; features?: FeatureState },
): string {
  const actions = new Set(allowedActions(member, o.scope).map((a) => a.kind))
  const queries = new Set(allowedQueries(member, o.scope).map((q) => q.kind))
  const parts = ['Esto es lo que puedo hacer por ti:']
  for (const t of TOPICS) {
    // Sin acceso a la auditoría, el historial solo muestra lo propio (history.ts).
    const query =
      t.query.kind === 'change_history' && !o.scope.can('audit:read')
        ? '«¿qué hice ayer por WhatsApp?»'
        : t.query.text
    const examples = [
      ...(t.query.kind && !queries.has(t.query.kind) ? [] : [query]),
      ...(Object.entries(t.changes) as [CopilotActionKind, string][])
        .filter(([k]) => actions.has(k))
        .slice(0, 1)
        .map(([, e]) => e),
    ]
    if (examples.length) parts.push('', t.title, ...examples.map((e) => `• ${e}`))
  }
  const images = o.features ? imagesHelpLine(o.features) : null
  if (images) parts.push('', images)
  const send = o.features ? teamSendHelpLine(o.features) : null
  if (send) parts.push(...(images ? [] : ['']), send)
  // el video para estados, solo si esta persona puede pedirlo (permiso de ver propiedades).
  const video = o.features && queries.has('make_video') ? videosHelpLine(o.features) : null
  if (video) parts.push(...(images || send ? [] : ['']), video)
  // la búsqueda en internet con su estado real (apagada / sin servicio / disponible).
  if (o.features) parts.push('', webHelpLine(o.features))
  parts.push('')
  if (member.canEdit) {
    parts.push(
      `Antes de cambiar algo te muestro el resumen y solo lo hago si respondes *SÍ*${o.group ? ' citando ese resumen' : ''} (${COPILOT_PROPOSAL_MINUTES} min).`,
    )
    const needsUser = Object.values(COPILOT_ACTIONS).some((a) => a.needsUser)
    if (!o.scope.teamUser && needsUser) {
      parts.push(
        'Para tomar chats y gestionar escalaciones, un administrador debe vincular tu WhatsApp a tu usuario del equipo en la plataforma.',
      )
    }
  } else {
    parts.push(
      'Tu nivel es «Solo consultar». Para hacer cambios, el administrador te debe dar el nivel «Consultar y hacer cambios».',
    )
  }
  if (o.group) parts.push('En el grupo háblame mencionándome (@) o respondiendo un mensaje mío.')
  parts.push('Pídeme lo que necesites en tus palabras.')
  return parts.join('\n')
}

/**
 * Ayuda para la persona, con los MISMOS permisos efectivos que usan las acciones (rol real del
 * usuario vinculado y si sigue activo): nunca ofrece algo que después se le negaría.
 */
export async function helpFor(
  deps: PipelineDeps,
  member: MemberRow,
  group: boolean,
): Promise<string> {
  const scope = await copilotScope(deps, member.tenantId, member, 'ayuda')
  const features = await loadFeatureState(deps, {
    tenantId: member.tenantId,
    member,
    now: new Date(),
  })
  return helpText(member, { group, scope, features })
}

/** Responde la ayuda (sin IA) en el chat del copiloto. */
export async function answerHelp(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: { chat: CopilotChat; member: MemberRow; job: InboundJob },
) {
  const { chat, member, job } = a
  await recordIn(deps, {
    tenantId: job.tenantId,
    chat,
    member,
    messageId: job.messageId,
    text: job.text,
    status: 'handled',
    reason: 'help',
  })
  await replyInChat(deps, channel, {
    tenantId: job.tenantId,
    chat,
    member,
    to: job.replyTo,
    text: await helpFor(deps, member, chat.group),
    quote: quoteOf(job),
    // en la bitácora (lo que la IA lee como historial) basta con saber que se mostró.
    log: '(Le mostré la ayuda: lo que puedo hacer por tema.)',
  })
}
