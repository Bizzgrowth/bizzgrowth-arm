import { describe, expect, it } from 'vitest'
import { capabilitiesFor } from '../../../src/modules/copilot/actions/registry'
import {
  describeFeatures,
  type FeatureState,
  IMAGES_WHERE,
  imagesHelpLine,
  offersWebSearch,
  TARGETS_WHERE,
  teamSendHelpLine,
  videosHelpLine,
  WEB_WHERE,
  webHelpLine,
} from '../../../src/modules/copilot/features'
import type { MemberRow } from '../../../src/modules/copilot/gate'
import { helpText } from '../../../src/modules/copilot/help'
import type { CopilotScope } from '../../../src/modules/copilot/scope'

const state = (images: Partial<FeatureState['images']>, over: Partial<FeatureState> = {}) =>
  ({
    images: {
      enabled: true,
      modelConfigured: true,
      canImages: true,
      canAnalyze: true,
      left: 12,
      ...images,
    },
    voiceCalls: true,
    canEdit: true,
    teamTargets: ['Automatizaciones y marketing'],
    webSearch: { enabled: false, service: true, left: null },
    ...over,
  }) satisfies FeatureState

const scope = {
  teamUser: { id: 'u', role: 'admin', name: 'D' },
  can: () => true,
  linkedUserGone: false,
  effectiveRole: 'admin',
} as unknown as CopilotScope
const member = { id: 'm', canEdit: true, canQuery: true } as MemberRow

describe('estado real de las funciones', () => {
  it('imágenes apagadas: no promete y dice quién lo enciende', () => {
    const lines = describeFeatures(state({ enabled: false })).join('\n')
    expect(lines).toContain('APAGADO en la inmobiliaria')
    expect(lines).toContain(IMAGES_WHERE)
    // enviar a otro destino del equipo no depende del interruptor (fotos de publicaciones).
    expect(lines).not.toContain('Imágenes con IA: DISPONIBLE')
    expect(imagesHelpLine(state({ enabled: false }))).toContain('apagado en tu inmobiliaria')
  })

  it('sin permiso propio: lo dice y manda a un administrador', () => {
    const none = describeFeatures(state({ canImages: false, canAnalyze: false })).join('\n')
    expect(none).toContain('NO tiene el permiso')
    expect(imagesHelpLine(state({ canImages: false, canAnalyze: false }))).toContain(
      'no tienes el permiso',
    )
    const half = describeFeatures(state({ canAnalyze: false })).join('\n')
    expect(half).toContain('DISPONIBLE crear y editar')
    expect(half).toContain('NO tiene el permiso de analizar')
  })

  it('sin modelo de imagen: lo dice', () => {
    expect(describeFeatures(state({ modelConfigured: false })).join('\n')).toContain(
      'falta el «Modelo para imágenes»',
    )
  })

  it('todo encendido: disponible con el cupo, voz y nivel', () => {
    const lines = describeFeatures(state({}))
    expect(lines.join('\n')).toContain('DISPONIBLE (crear, editar y analizar imágenes)')
    expect(lines.join('\n')).toContain('Cupo restante hoy: 12')
    expect(lines.join('\n')).toContain('Llamadas de voz: encendidas')
    expect(lines[0]).toContain('hacer cambios')
  })

  it('voz apagada y solo consultar', () => {
    const lines = describeFeatures(state({}, { voiceCalls: false, canEdit: false })).join('\n')
    expect(lines).toContain('Llamadas de voz: APAGADAS')
    expect(lines).toContain('solo consultar')
  })

  it('la ayuda fija refleja el estado', () => {
    const off = helpText(member, { group: false, scope, features: state({ enabled: false }) })
    expect(off).toContain('apagado en tu inmobiliaria')
    const noPerm = helpText(member, {
      group: false,
      scope,
      features: state({ canImages: false, canAnalyze: false }),
    })
    expect(noPerm).toContain('no tienes el permiso')
    const on = helpText(member, { group: false, scope, features: state({}) })
    expect(on).toContain('Puedo crear, editar y analizar imágenes')
    expect(on).toContain('Hoy te quedan 12')
    expect(helpText(member, { group: false, scope })).not.toContain('imágenes')
  })

  it('Enviar imágenes a otro destino del equipo, según el estado real', () => {
    const on = describeFeatures(state({})).join(' ')
    expect(on).toContain('send_image_to_team): DISPONIBLE')
    const none = describeFeatures(state({}, { teamTargets: [] })).join(' ')
    expect(none).toContain('NO hay destinos registrados')
    expect(none).toContain(TARGETS_WHERE)
    const ro = describeFeatures(state({}, { canEdit: false })).join(' ')
    expect(ro).toContain('necesita el nivel de cambios')
    expect(teamSendHelpLine(state({}))).toContain('Automatizaciones y marketing')
    expect(teamSendHelpLine(state({}, { teamTargets: [] }))).toContain('no hay destinos')
    expect(teamSendHelpLine(state({}, { canEdit: false }))).toBeNull()
    expect(helpText(member, { group: false, scope, features: state({}) })).toContain(
      'Puedo enviar una vista previa o una foto a: Automatizaciones y marketing',
    )
  })

  it('Video para estados con su cupo real, sin depender de las imágenes con IA', () => {
    const on = describeFeatures(state({ enabled: false }, { videos: { daily: 10, left: 7 } }))
    expect(on.join(' ')).toContain('Video para estados / reels (make_video): DISPONIBLE')
    expect(on.join(' ')).toContain('Quedan 7 de 10 hoy')
    const full = describeFeatures(state({}, { videos: { daily: 10, left: 0 } })).join(' ')
    expect(full).toContain('llegó al tope de hoy (10)')
    expect(videosHelpLine(state({}, { videos: { daily: 10, left: 3 } }))).toContain(
      '«hazme un video del 101»',
    )
    expect(videosHelpLine(state({}))).toBeNull()
    const help = helpText(member, {
      group: false,
      scope,
      features: state({ enabled: false }, { videos: { daily: 10, left: 3 } }),
    })
    expect(help).toContain('Te armo un video vertical')
    // Sin permiso de ver propiedades no se ofrece.
    const noRead = { ...scope, can: (p: string) => p !== 'properties:read' } as CopilotScope
    expect(
      helpText(member, {
        group: false,
        scope: noRead,
        features: state({}, { videos: { daily: 10, left: 3 } }),
      }),
    ).not.toContain('video vertical')
  })
})

describe('búsqueda en internet: estado real y si se ofrece', () => {
  const web = (w: Partial<FeatureState['webSearch']>) =>
    state({}, { webSearch: { enabled: true, service: true, left: 7, ...w } })
  const names = (offer: { webSearch?: boolean }) =>
    capabilitiesFor(member, scope, offer).map((c) => c.name)

  it('apagada: la IA no la recibe, no promete y dice quién la enciende', () => {
    const off = state({})
    expect(offersWebSearch(off)).toBe(false)
    expect(names({ webSearch: offersWebSearch(off) })).not.toContain('web_search')
    // Sin `offer` (cualquier otro llamador) tampoco se ofrece.
    expect(names({})).not.toContain('web_search')
    const lines = describeFeatures(off).join('\n')
    expect(lines).toContain('Búsqueda en internet (precios del m², competencia, noticias): APAGADA')
    expect(lines).toContain(WEB_WHERE)
    expect(webHelpLine(off)).toContain('apagado en tu inmobiliaria')
  })

  it('encendida sin buscador en el servidor: «sin servicio», tampoco se ofrece', () => {
    const s = web({ service: false, left: null })
    expect(offersWebSearch(s)).toBe(false)
    expect(describeFeatures(s).join('\n')).toContain('sin servicio')
    expect(webHelpLine(s)).toContain('no está disponible')
  })

  it('encendida y con buscador: se ofrece como consulta, con el cupo', () => {
    const s = web({})
    expect(offersWebSearch(s)).toBe(true)
    const cap = capabilitiesFor(member, scope, { webSearch: true }).find(
      (c) => c.name === 'web_search',
    )
    expect(cap?.mode).toBe('query')
    expect(describeFeatures(s).join('\n')).toContain('Búsqueda en internet: DISPONIBLE')
    expect(describeFeatures(s).join('\n')).toContain('Cupo restante hoy de la inmobiliaria: 7')
    expect(helpText(member, { group: false, scope, features: s })).toContain('Busco en internet')
    expect(webHelpLine(web({ left: 0 }))).toContain('cupo')
  })

  it('cualquier nivel (también «Solo consultar») la puede pedir', () => {
    const readOnly = { ...member, canEdit: false } as MemberRow
    const caps = capabilitiesFor(readOnly, scope, { webSearch: true }).map((c) => c.name)
    expect(caps).toContain('web_search')
  })
})
