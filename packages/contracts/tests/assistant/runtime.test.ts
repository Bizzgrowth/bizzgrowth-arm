import { describe, expect, it } from 'vitest'
import { defaultAssistantConfig } from '../../src/assistant/config'
import {
  ASSISTANT_CORE_GUARANTEES,
  ASSISTANT_NODE_GUARANTEES,
} from '../../src/assistant/guarantees'
import { ASSISTANT_NODE_IDS } from '../../src/assistant/nodes'
import { assistantRestoreSchema, assistantStateSchema } from '../../src/assistant/routes'
import {
  ASSISTANT_TOOLS,
  assistantRuntimeJsonSchema,
  assistantRuntimeSchema,
  CREATIVITY_TEMPERATURE,
} from '../../src/assistant/runtime'

const uuid = '00000000-0000-4000-8000-000000000001'

function runtimeExample() {
  const { nodes } = defaultAssistantConfig()
  return {
    schema_version: 5,
    version: { id: uuid, number: 7, mode: 'published' },
    tools: [...ASSISTANT_TOOLS],
    model: { temperature: CREATIVITY_TEMPERATURE[3] },
    limits: { max_properties: 3, rag_max_chars: 2000, history_token_budget: 4000 },
    nodes: {
      ...nodes,
      hours: {
        ...nodes.hours,
        team_hours: {
          start: '08:00',
          end: '18:00',
          days: [1, 2, 3, 4, 5, 6],
          timezone: 'America/Bogota',
        },
        closed_dates: ['2026-12-08'],
        open_now: false,
      },
    },
    catalog: {
      list_url: 'https://ejemplo.co/p/andina',
      property_url: 'https://ejemplo.co/p/andina/propiedades/{id}',
    },
  }
}

describe('bloque de la IA (§5.4)', () => {
  it('acepta el bloque del diseño y exige los datos de la empresa en Horario', () => {
    expect(assistantRuntimeSchema.safeParse(runtimeExample()).success).toBe(true)
    const sinHorario = runtimeExample()
    sinHorario.nodes.hours = { ...defaultAssistantConfig().nodes.hours } as never
    expect(assistantRuntimeSchema.safeParse(sinHorario).success).toBe(false)
    const malaUrl = { ...runtimeExample(), catalog: { list_url: 'x', property_url: 'y' } }
    expect(assistantRuntimeSchema.safeParse(malaUrl).success).toBe(false)
  })

  it('creatividad 1–5 nunca da temperatura 0', () => {
    expect(Object.values(CREATIVITY_TEMPERATURE).every((t) => t > 0 && t <= 1)).toBe(true)
  })

  it('exporta JSON Schema (paridad con Pydantic): los 11 nodos y los campos son obligatorios', () => {
    const schema = assistantRuntimeJsonSchema() as {
      required: string[]
      properties: {
        nodes: { required: string[]; properties: Record<string, { required: string[] }> }
      }
    }
    expect(schema.required).toEqual([
      'schema_version',
      'version',
      'tools',
      'model',
      'limits',
      'nodes',
      'catalog',
    ])
    expect(schema.properties.nodes.required).toEqual([...ASSISTANT_NODE_IDS])
    expect(schema.properties.nodes.properties.hours?.required).toEqual(
      expect.arrayContaining(['after_hours_mode', 'team_hours', 'closed_dates', 'open_now']),
    )
    expect(JSON.stringify(schema)).toContain('"maximum":5')
  })
})

describe('garantías fijas', () => {
  it('núcleo y una lista por cada nodo, nunca vacías', () => {
    expect(ASSISTANT_CORE_GUARANTEES.length).toBeGreaterThan(5)
    for (const id of ASSISTANT_NODE_IDS) {
      expect(ASSISTANT_NODE_GUARANTEES[id].length, id).toBeGreaterThan(0)
    }
  })
})

describe('entradas y salidas de las rutas', () => {
  it('restaurar publicando exige nota; llevar al borrador no', () => {
    expect(assistantRestoreSchema.safeParse({ expectedRevision: 1 }).success).toBe(false)
    expect(
      assistantRestoreSchema.safeParse({ expectedRevision: 1, note: 'Vuelve la v3' }).success,
    ).toBe(true)
    expect(assistantRestoreSchema.safeParse({ expectedRevision: 1, mode: 'draft' }).success).toBe(
      true,
    )
    expect(
      assistantRestoreSchema.safeParse({ expectedRevision: 1, note: 'ab' }).success,
      'nota de 3 a 300',
    ).toBe(false)
  })

  it('el estado del módulo valida una respuesta típica', () => {
    const state = {
      draft: defaultAssistantConfig(),
      draftRevision: 0,
      draftBaseVersionId: uuid,
      draftUpdatedAt: null,
      draftUpdatedBy: null,
      published: {
        id: uuid,
        number: 1,
        note: 'Configuración inicial',
        source: 'seed',
        restoredFromId: null,
        restoredFromNumber: null,
        createdBy: null,
        createdAt: '2026-11-22T10:00:00.000Z',
        isPublished: true,
      },
      changedNodes: [],
      notices: [],
    }
    expect(assistantStateSchema.safeParse(state).success).toBe(true)
  })
})
