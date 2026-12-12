import { eq } from 'drizzle-orm'
import { copilotVoiceSettings } from '../../db/schema'
import { resolveImageModels } from '../ai-providers/image-models'
import { teamDestinations } from './actions/image-send'
import { imagesUsed, loadImagesConfig } from './actions/image-store'
import type { CopilotDeps } from './actions/types'
import { videosUsed } from './actions/video'
import type { MemberRow } from './gate'
import { loadWebConfig, webSearchesUsed } from './web-config'

/*
 * ESTADO REAL de las funciones del copiloto para ESA persona. La IA y la ayuda fija solo
 * deben prometer lo que de verdad está disponible: si algo existe pero está apagado o sin permiso,
 * se dice en una línea con el porqué y quién lo activa. La validación de la API sigue mandando
 * (image-gen.ts / registry.ts): esto solo evita que el copiloto prometa lo que se va a rechazar.
 */

export interface FeatureState {
  images: {
    enabled: boolean
    modelConfigured: boolean
    canImages: boolean
    canAnalyze: boolean
    /** Imágenes que le quedan hoy a la persona (mínimo entre su tope y el de la inmobiliaria). */
    left: number | null
  }
  /**
   * video para estados / reels (servicio `media`, sin IA de imágenes: no depende del
   * interruptor de imágenes). Tope diario por inmobiliaria y los que le quedan hoy.
   */
  videos?: { daily: number; left: number }
  voiceCalls: boolean
  canEdit: boolean
  /** NOMBRES de los destinos del equipo a los que se puede enviar una imagen. */
  teamTargets: string[]
  /** búsqueda en internet (interruptor de la inmobiliaria, buscador del servidor y cupo). */
  webSearch: {
    enabled: boolean
    /** ¿El buscador propio (SearXNG) está configurado en este servidor? */
    service: boolean
    /** Búsquedas que le quedan hoy a la inmobiliaria (null = apagada o sin servicio). */
    left: number | null
  }
}

export const TARGETS_WHERE = 'Configuración › Notificaciones (avisos al equipo)'

export const IMAGES_WHERE = 'Configuración › Notificaciones › Copiloto del equipo › Imágenes con IA'
export const WEB_WHERE =
  'Configuración › Notificaciones › Copiloto del equipo › Búsqueda en internet'

/** ¿se le ofrece `web_search` a la IA? Solo encendida y con buscador (apagada = no existe). */
export const offersWebSearch = (s: FeatureState) => s.webSearch.enabled && s.webSearch.service

function webLine(s: FeatureState): string {
  const w = s.webSearch
  if (!w.enabled) {
    return `Búsqueda en internet (precios del m², competencia, noticias): APAGADA en la inmobiliaria. NO digas que puedes buscar en internet ni inventes datos de afuera; di que existe pero está apagada y que un administrador la enciende en ${WEB_WHERE}.`
  }
  if (!w.service) {
    return 'Búsqueda en internet: encendida, pero el buscador del servidor no está disponible (sin servicio): hoy NO puedes buscar en internet; dilo así y no inventes datos de afuera.'
  }
  if (w.left !== null && w.left <= 0) {
    return 'Búsqueda en internet: se acabó el cupo de hoy de la inmobiliaria; si la piden, usa web_search igual (el sistema avisa el cupo) y no inventes datos de afuera.'
  }
  return `Búsqueda en internet: DISPONIBLE (consulta web_search; el sistema responde citando las fuentes).${w.left === null ? '' : ` Cupo restante hoy de la inmobiliaria: ${w.left} búsqueda(s).`}`
}

/** Líneas en español para la IA (puro: se prueba sin base). */
export function describeFeatures(s: FeatureState): string[] {
  const out: string[] = []
  out.push(
    s.canEdit
      ? 'Nivel de la persona: consultar y hacer cambios.'
      : 'Nivel de la persona: solo consultar (no puede pedir cambios; un administrador le puede dar el nivel de cambios).',
  )
  const i = s.images
  if (!i.enabled) {
    out.push(
      `Imágenes con IA (crear y editar fotos, analizar imágenes): APAGADO en la inmobiliaria. NO digas que puedes crear, editar ni analizar imágenes; di que existe pero está apagado y que un administrador lo enciende en ${IMAGES_WHERE}.`,
    )
  } else if (!i.modelConfigured) {
    out.push(
      'Imágenes con IA: encendido, pero falta el «Modelo para imágenes» en la Consola de plataforma › IA, así que hoy NO puedes crear ni editar imágenes; díselo así.',
    )
  } else {
    const make = i.canImages
    const look = i.canAnalyze
    const left = i.left === null ? '' : ` Cupo restante hoy: ${Math.max(i.left, 0)} imagen(es).`
    if (make && look) {
      out.push(`Imágenes con IA: DISPONIBLE (crear, editar y analizar imágenes).${left}`)
    } else if (!make && !look) {
      out.push(
        'Imágenes con IA: encendido en la inmobiliaria, pero esta persona NO tiene el permiso de crear y editar ni el de analizar imágenes. NO le prometas nada de imágenes; dile que no tiene el permiso y que se lo pida a un administrador.',
      )
    } else {
      out.push(
        `Imágenes con IA: ${make ? 'DISPONIBLE crear y editar; NO tiene el permiso de analizar (pídeselo a un administrador)' : 'DISPONIBLE analizar; NO tiene el permiso de crear y editar (pídeselo a un administrador)'}.${left}`,
      )
    }
  }
  if (s.videos) {
    out.push(
      s.videos.left > 0
        ? `Video para estados / reels (make_video): DISPONIBLE, sin IA de imágenes (lo arma nuestro servidor con las fotos y los datos de la ficha). Quedan ${s.videos.left} de ${s.videos.daily} hoy en la inmobiliaria.`
        : `Video para estados / reels: la inmobiliaria llegó al tope de hoy (${s.videos.daily}); no prometas uno nuevo hasta mañana (un administrador cambia el tope en ${IMAGES_WHERE}).`,
    )
  }
  out.push(
    !s.canEdit
      ? 'Enviar imágenes a otro grupo o número del equipo (send_image_to_team): necesita el nivel de cambios; no lo ofrezcas.'
      : s.teamTargets.length
        ? 'Enviar una vista previa o una foto a otro grupo o número del equipo (send_image_to_team): DISPONIBLE, solo a los «Destinos del equipo» de abajo, con el SÍ de la persona.'
        : `Enviar imágenes a otro grupo o número del equipo: NO hay destinos registrados; di que un administrador los agrega en ${TARGETS_WHERE}.`,
  )
  out.push(
    s.voiceCalls
      ? 'Llamadas de voz: encendidas en la inmobiliaria (el equipo puede llamar al copiloto).'
      : 'Llamadas de voz: APAGADAS en la inmobiliaria; no ofrezcas llamar por voz (un administrador las configura en Configuración › Notificaciones › Copiloto del equipo).',
  )
  out.push(webLine(s))
  return out
}

/** línea de la ayuda fija sobre enviar imágenes a otro destino del equipo. */
export function teamSendHelpLine(s: FeatureState): string | null {
  if (!s.canEdit) return null
  if (!s.teamTargets.length) {
    return `📤 Puedo enviar una vista previa a otro grupo del equipo, pero no hay destinos registrados: un administrador los agrega en ${TARGETS_WHERE}.`
  }
  return `📤 Puedo enviar una vista previa o una foto a: ${s.teamTargets.slice(0, 5).join(', ')}${s.teamTargets.length > 5 ? '…' : ''} (con tu SÍ).`
}

/** línea de la búsqueda en internet para la ayuda fija. */
export function webHelpLine(s: FeatureState): string {
  const w = s.webSearch
  if (!w.enabled) {
    return `🌐 Puedo buscar en internet (precio del m², proyectos de la competencia…), pero está apagado en tu inmobiliaria: un administrador lo enciende en ${WEB_WHERE}.`
  }
  if (!w.service) {
    return '🌐 La búsqueda en internet está encendida, pero el buscador del servidor no está disponible: avísale a un administrador.'
  }
  if (w.left !== null && w.left <= 0) {
    return '🌐 Puedo buscar en internet, pero hoy ya se usó todo el cupo de la inmobiliaria: mañana vuelve.'
  }
  return `🌐 Busco en internet y te cito las fuentes (p. ej. «¿a cuánto está el m² en Chía?»).${w.left === null ? '' : ` Hoy le quedan ${w.left} a la inmobiliaria.`}`
}

/** Una línea para la ayuda fija: null si no hay nada que aclarar. */
export function imagesHelpLine(s: FeatureState): string | null {
  const i = s.images
  if (!i.enabled) {
    return `🖼️ Puedo crear y editar imágenes, pero está apagado en tu inmobiliaria: un administrador lo enciende en ${IMAGES_WHERE}.`
  }
  if (!i.modelConfigured) {
    return '🖼️ Las imágenes con IA están encendidas, pero falta configurar el modelo de imágenes en la Consola de plataforma; un administrador lo completa.'
  }
  if (!i.canImages && !i.canAnalyze) {
    return '🖼️ Puedo crear, editar y analizar imágenes, pero no tienes el permiso: pídeselo a un administrador.'
  }
  if (!i.canImages) {
    return '🖼️ Puedo analizar imágenes. Para crearlas o editarlas no tienes el permiso: pídeselo a un administrador.'
  }
  if (!i.canAnalyze) {
    return '🖼️ Puedo crear y editar imágenes. Para analizarlas no tienes el permiso: pídeselo a un administrador.'
  }
  return `🖼️ Puedo crear, editar y analizar imágenes (mándame la foto y dime qué quieres).${i.left === null ? '' : ` Hoy te quedan ${Math.max(i.left, 0)}.`}`
}

/** línea de la ayuda fija para el video (solo si la persona puede pedirlo). */
export function videosHelpLine(s: FeatureState): string | null {
  if (!s.videos) return null
  return s.videos.left > 0
    ? '🎬 Te armo un video vertical para tu estado o un reel con las fotos y los datos de un apartamento: «hazme un video del 101».'
    : `🎬 Hoy ya se hicieron los ${s.videos.daily} videos para estados del día; mañana te armo más.`
}

export async function loadFeatureState(
  deps: Pick<CopilotDeps, 'data' | 'env'> & Parameters<typeof resolveImageModels>[0],
  a: { tenantId: string; member: MemberRow; now: Date },
): Promise<FeatureState> {
  const config = await loadImagesConfig(deps, a.tenantId)
  const models = config.enabled ? await resolveImageModels(deps) : null
  let left: number | null = null
  if (config.enabled && models) {
    const used = await imagesUsed(deps, { tenantId: a.tenantId, memberId: a.member.id, now: a.now })
    left = Math.min(config.memberDaily - used.member, config.tenantDaily - used.tenant)
  }
  const videosToday = await videosUsed(deps, a.tenantId, a.now)
  const [voice] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ enabled: copilotVoiceSettings.enabled })
        .from(copilotVoiceSettings)
        .where(eq(copilotVoiceSettings.tenantId, a.tenantId)),
    { readOnly: true },
  )
  const web = await loadWebConfig(deps, a.tenantId)
  const service = Boolean(deps.env.SEARXNG_URL)
  const webLeft =
    web.enabled && service
      ? web.tenantDaily - (await webSearchesUsed(deps, { tenantId: a.tenantId, now: a.now }))
      : null
  return {
    images: {
      enabled: config.enabled,
      modelConfigured: models !== null,
      canImages: a.member.canImages,
      canAnalyze: a.member.canAnalyze,
      left,
    },
    videos: { daily: config.videoDaily, left: Math.max(config.videoDaily - videosToday, 0) },
    voiceCalls: voice?.enabled ?? false,
    canEdit: a.member.canEdit,
    teamTargets: (await teamDestinations(deps, a.tenantId)).map((d) => d.label),
    webSearch: {
      enabled: web.enabled,
      service,
      left: webLeft === null ? null : Math.max(webLeft, 0),
    },
  }
}
