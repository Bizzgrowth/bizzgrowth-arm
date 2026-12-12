import {
  ASSISTANT_EDGES,
  ASSISTANT_NODE_IDS,
  defaultAssistantConfig,
} from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { buildEdges, buildNodes } from '@/features/assistant-config/canvas/layout'
import { edgeLabel, nodeSummary } from '@/features/assistant-config/node-summary'
import { nodeDefaults, nodeFields } from '@/features/assistant-config/schema-fields'

describe('resúmenes y etiquetas generados de los parámetros', () => {
  it('cada nodo tiene un resumen de una línea que cambia con sus parámetros', () => {
    const c = defaultAssistantConfig()
    for (const id of ASSISTANT_NODE_IDS) expect(nodeSummary(c, id).length).toBeGreaterThan(5)
    expect(nodeSummary(c, 'qualification')).toBe(
      'Pregunta: compra o arriendo*, ciudad o zona, presupuesto',
    )
    expect(nodeSummary(c, 'scheduling')).toBe(
      'Visitas de 60 min · 3 horarios · 2 h de anticipación',
    )
    c.nodes.search.max_properties = 1
    c.nodes.search.auto_album = false
    expect(nodeSummary(c, 'search')).toBe('Hasta 1 propiedad')
    c.nodes.welcome.assistant_name = 'Sofi'
    expect(nodeSummary(c, 'welcome')).toBe('Se presenta como «Sofi»')
  })

  it('las conexiones explican la condición de paso y reaccionan a los nodos apagados', () => {
    const c = defaultAssistantConfig()
    const label = (id: string) => {
      const e = ASSISTANT_EDGES.find((x) => x.id === id)
      if (!e) throw new Error(`sin conexión ${id}`)
      return edgeLabel(c, e)
    }
    expect(label('qualification->search')).toBe('Busca cuando conoce: compra o arriendo')
    expect(label('welcome->search')).toBeNull()
    c.nodes.qualification.enabled = false
    c.nodes.scheduling.enabled = false
    expect(label('welcome->search')).toBe('Va directo a buscar')
    expect(label('search->scheduling')).toBe('Agenda apagada: anota y escala')
    const edges = buildEdges(c, () => {})
    expect(edges).toHaveLength(ASSISTANT_EDGES.length)
    expect(edges.find((e) => e.id === 'welcome->search')?.data?.muted).toBe(false)
    expect(edges.find((e) => e.id === 'qualification->search')?.data?.muted).toBe(true)
    // Al hacer clic en la conexión se abre el nodo que la gobierna.
    expect(edges.find((e) => e.id === 'search->escalation')?.data?.governedBy).toBe('escalation')
  })

  it('el lienzo usa las posiciones fijas de contracts (11 tarjetas + 3 filas)', () => {
    const nodes = buildNodes(defaultAssistantConfig(), 'search', ['rules'], () => {})
    expect(nodes.filter((n) => n.type === 'assistant')).toHaveLength(11)
    expect(nodes.filter((n) => n.type === 'lane')).toHaveLength(3)
    const search = nodes.find((n) => n.id === 'search')
    expect(search?.data).toMatchObject({ selected: true, changed: false })
    expect(nodes.find((n) => n.id === 'rules')?.data).toMatchObject({ changed: true })
  })
})

describe('formularios generados de los esquemas de contracts', () => {
  it('tipos, límites y valores por defecto salen del esquema', () => {
    const scheduling = Object.fromEntries(nodeFields('scheduling').map((f) => [f.name, f]))
    expect(scheduling.duration_minutes?.spec).toEqual({ kind: 'int', min: 30, max: 120 })
    expect(scheduling.duration_minutes?.defaultValue).toBe(60)
    expect(scheduling.required_data?.spec).toMatchObject({ kind: 'enum-list', max: 4 })
    expect(scheduling.allow_cancel?.spec).toEqual({ kind: 'boolean' })
    expect(scheduling.enabled).toBeUndefined()
    const welcome = Object.fromEntries(nodeFields('welcome').map((f) => [f.name, f]))
    expect(welcome.assistant_name?.spec).toEqual({ kind: 'text', min: 2, max: 40, nullable: true })
    expect(welcome.greeting_guide?.spec).toMatchObject({ kind: 'text', max: 600 })
    const rules = Object.fromEntries(nodeFields('rules').map((f) => [f.name, f]))
    expect(rules.never_say?.spec).toMatchObject({
      kind: 'object-list',
      max: 20,
      item: { text: { kind: 'text', max: 120 }, block_in_output: { kind: 'boolean' } },
    })
    expect(rules.out_of_scope?.spec).toMatchObject({ kind: 'text-list', max: 10, itemMax: 120 })
    const style = Object.fromEntries(nodeFields('style').map((f) => [f.name, f]))
    expect(style.address_as?.spec).toEqual({ kind: 'enum', options: ['tu', 'usted'] })
    expect(nodeDefaults('knowledge')).toMatchObject({ precision: 'normal', top_k: 3 })
  })

  it('todos los nodos generan su formulario (ningún campo cae en un tipo desconocido)', () => {
    for (const id of ASSISTANT_NODE_IDS) {
      for (const f of nodeFields(id))
        expect([id, f.name, f.label.length > 0]).toEqual([id, f.name, true])
    }
    expect(nodeFields('memory').map((f) => f.spec)).toEqual([
      { kind: 'enum', options: ['normal', 'wide'] },
    ])
  })
})
