import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_FREE_TEXT_MAX,
  ASSISTANT_SCHEMA_VERSION,
  assistantConfigSchema,
  defaultAssistantConfig,
} from '../../src/assistant/config'
import {
  assistantChangedNodes,
  assistantChangedPaths,
  assistantDiff,
} from '../../src/assistant/labels'
import {
  API_ONLY_RULE_FIELDS,
  ASSISTANT_NODE_SCHEMAS,
  ESCALATION_REASONS,
  FIXED_ESCALATION_REASONS,
} from '../../src/assistant/node-schemas'
import { ASSISTANT_EDGES, ASSISTANT_NODE_IDS, ASSISTANT_NODES } from '../../src/assistant/nodes'
import { patchSchemaOf } from '../../src/common'

const issuesOf = (input: unknown) => {
  const r = assistantConfigSchema.safeParse(input)
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
}

describe('valores por defecto (§5.2)', () => {
  it('una configuración vacía queda completa con los valores del diseño', () => {
    const c = defaultAssistantConfig()
    expect(c.schema_version).toBe(ASSISTANT_SCHEMA_VERSION)
    expect(Object.keys(c.nodes)).toEqual([...ASSISTANT_NODE_IDS])
    expect(c.nodes.welcome).toEqual({
      enabled: true,
      assistant_name: null,
      greeting_guide: '',
      mention_catalog: false,
    })
    expect(c.nodes.qualification.questions).toEqual([
      { field: 'operation', required: true },
      { field: 'location', required: false },
      { field: 'budget', required: false },
    ])
    expect(c.nodes.qualification.strategy).toBe('show_first')
    expect(c.nodes.search).toMatchObject({
      max_properties: 3,
      auto_album: false,
      list_max: 10,
      media_per_property: 3,
      media_per_turn: 5,
      catalog_link: true,
    })
    expect(c.nodes.scheduling).toMatchObject({
      enabled: true,
      duration_minutes: 60,
      buffer_minutes: 15,
      min_notice_hours: 2,
      horizon_days: 14,
      slots_to_offer: 3,
      required_data: ['full_name', 'document_id'],
      max_reschedules: 2,
      late_cancel_hours: 24,
    })
    expect(c.nodes.reminders).toMatchObject({ no_show_minutes: 30, no_show_alert_after: 2 })
    expect(c.nodes.escalation.reasons).toEqual(ESCALATION_REASONS.filter((r) => r !== 'financing'))
    expect(c.nodes.knowledge).toMatchObject({ precision: 'normal', top_k: 3, chunk_chars: 1000 })
    expect(c.nodes.memory.depth).toBe('normal')
    expect(c.nodes.style).toMatchObject({ address_as: 'tu', emojis: 'few', creativity: 3 })
    expect(c.nodes.style.examples).toHaveLength(5)
  })

  it('la ventana antes de responder exige mínimo ≤ máximo ≤ tope', () => {
    const rules = (r: Record<string, number>) => issuesOf({ nodes: { rules: r } })
    expect(rules({ reply_wait_min_seconds: 5, reply_wait_max_seconds: 8 })).toEqual([])
    expect(rules({ reply_wait_min_seconds: 9, reply_wait_max_seconds: 8 })).toEqual([
      'nodes.rules.reply_wait_max_seconds: La espera si sigue escribiendo no puede ser menor que el silencio antes de responder',
    ])
    expect(rules({ reply_wait_max_seconds: 25, reply_wait_cap_seconds: 20 })).toEqual([
      'nodes.rules.reply_wait_cap_seconds: El tope no puede ser menor que la espera si sigue escribiendo',
    ])
    expect(rules({ reply_wait_cap_seconds: 121 })).toHaveLength(1)
  })

  it('tope de «sin respuesta» seguidos: 3 por defecto, de 1 a 10, solo para la API', () => {
    expect(defaultAssistantConfig().nodes.rules.no_reply_max_streak).toBe(3)
    const rules = (r: Record<string, number>) => issuesOf({ nodes: { rules: r } })
    expect(rules({ no_reply_max_streak: 1 })).toEqual([])
    expect(rules({ no_reply_max_streak: 10 })).toEqual([])
    expect(rules({ no_reply_max_streak: 0 })).toHaveLength(1)
    expect(rules({ no_reply_max_streak: 11 })).toHaveLength(1)
    expect(API_ONLY_RULE_FIELDS).toContain('no_reply_max_streak')
    // el umbral de intentos de manipulación también es solo de la API.
    expect(defaultAssistantConfig().nodes.rules.abuse_manipulation_attempts).toBe(4)
    expect(rules({ abuse_manipulation_attempts: 1 })).toHaveLength(1)
    expect(rules({ abuse_manipulation_attempts: 20 })).toEqual([])
    expect(API_ONLY_RULE_FIELDS).toContain('abuse_manipulation_attempts')
  })

  it('los valores por defecto no se comparten entre llamadas (sin mutaciones cruzadas)', () => {
    const a = defaultAssistantConfig()
    a.nodes.style.examples.pop()
    a.nodes.search.card_fields.pop()
    expect(defaultAssistantConfig().nodes.style.examples).toHaveLength(5)
    expect(defaultAssistantConfig().nodes.search.card_fields).toHaveLength(5) // sin «reference» por defecto
  })

  it('cada nodo tiene metadatos, y las conexiones unen nodos existentes', () => {
    expect(ASSISTANT_NODES.map((n) => n.id)).toEqual([...ASSISTANT_NODE_IDS])
    const ids = new Set<string>(ASSISTANT_NODE_IDS)
    for (const e of ASSISTANT_EDGES) {
      expect(ids.has(e.source) && ids.has(e.target) && ids.has(e.governedBy), e.id).toBe(true)
    }
  })
})

describe('límites por nodo', () => {
  it.each([
    ['search', { max_properties: 6 }, 'nodes.search.max_properties'],
    ['search', { max_properties: 0 }, 'nodes.search.max_properties'],
    ['scheduling', { duration_minutes: 29 }, 'nodes.scheduling.duration_minutes'],
    ['scheduling', { buffer_minutes: 61 }, 'nodes.scheduling.buffer_minutes'],
    ['scheduling', { slots_to_offer: 1.5 }, 'nodes.scheduling.slots_to_offer'],
    [
      'qualification',
      { max_questions_per_message: 3 },
      'nodes.qualification.max_questions_per_message',
    ],
    ['knowledge', { top_k: 9 }, 'nodes.knowledge.top_k'],
    ['knowledge', { chunk_overlap: 301 }, 'nodes.knowledge.chunk_overlap'],
    ['style', { creativity: 6 }, 'nodes.style.creativity'],
    ['welcome', { assistant_name: 'A' }, 'nodes.welcome.assistant_name'],
    ['welcome', { greeting_guide: 'x'.repeat(601) }, 'nodes.welcome.greeting_guide'],
    ['rules', { extra_instructions: 'x'.repeat(4001) }, 'nodes.rules.extra_instructions'],
    ['memory', { depth: 'infinite' }, 'nodes.memory.depth'],
  ])('%s %j → error en %s', (node, values, path) => {
    const issues = issuesOf({ nodes: { [node]: values } })
    expect(
      issues.some((i) => i.startsWith(path)),
      issues.join('\n'),
    ).toBe(true)
  })

  it('listas: topes y sin repetidos', () => {
    const q = { field: 'budget', required: false }
    expect(issuesOf({ nodes: { qualification: { questions: [q, q] } } })).toHaveLength(1)
    expect(
      issuesOf({
        nodes: { rules: { never_say: Array.from({ length: 21 }, () => ({ text: 'no' })) } },
      }),
    ).toHaveLength(1)
    expect(issuesOf({ nodes: { search: { card_fields: ['price', 'price'] } } })).toHaveLength(1)
  })

  it('los nodos obligatorios no se apagan; los opcionales sí', () => {
    for (const n of ASSISTANT_NODES) {
      const issues = issuesOf({ nodes: { [n.id]: { enabled: false } } })
      expect(issues.length > 0, n.id).toBe(n.required)
    }
  })

  it('el nombre completo siempre se pide para agendar', () => {
    expect(issuesOf({ nodes: { scheduling: { required_data: ['document_id'] } } })).toHaveLength(1)
  })

  it('los motivos de escalación fijos no se pueden desmarcar', () => {
    for (const fixed of FIXED_ESCALATION_REASONS) {
      const reasons = ESCALATION_REASONS.filter((r) => r !== fixed)
      expect(issuesOf({ nodes: { escalation: { reasons } } }), fixed).toHaveLength(1)
    }
    expect(issuesOf({ nodes: { escalation: { reasons: [...FIXED_ESCALATION_REASONS] } } })).toEqual(
      [],
    )
  })
})

describe('reglas entre nodos (superRefine)', () => {
  it('Agendamiento apagado apaga Recordatorios (se normaliza, no es error)', () => {
    const c = assistantConfigSchema.parse({ nodes: { scheduling: { enabled: false } } })
    expect(c.nodes.reminders.enabled).toBe(false)
    const on = assistantConfigSchema.parse({ nodes: { reminders: { enabled: true } } })
    expect(on.nodes.reminders.enabled).toBe(true)
  })

  it('la cancelación tardía debe ser menor que el horizonte de la agenda', () => {
    const issues = issuesOf({ nodes: { scheduling: { horizon_days: 1, late_cancel_hours: 24 } } })
    expect(issues).toEqual([
      'nodes.scheduling.late_cancel_hours: La cancelación tardía debe ser menor que el horizonte de la agenda',
    ])
    expect(issuesOf({ nodes: { scheduling: { horizon_days: 2, late_cancel_hours: 24 } } })).toEqual(
      [],
    )
  })

  it(`la suma de textos libres no pasa de ${ASSISTANT_FREE_TEXT_MAX}`, () => {
    const long = (n: number) => 'x'.repeat(n)
    const issues = issuesOf({
      nodes: {
        rules: { extra_instructions: long(4000) },
        style: {
          examples: Array.from({ length: 5 }, () => ({ client: long(300), assistant: long(300) })),
        },
        welcome: { greeting_guide: long(600) },
        hours: { after_hours_guide: long(300) },
        escalation: { client_message_guide: long(300) },
      },
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain('máximo 8000')
  })
})

describe('parches por nodo (patchSchemaOf)', () => {
  it('cada nodo admite parche sin defaults: no pisa lo que no se envía', () => {
    for (const id of ASSISTANT_NODE_IDS) {
      const patch = patchSchemaOf(ASSISTANT_NODE_SCHEMAS[id])
      expect(patch.parse({}), id).toEqual({})
    }
    const patch = patchSchemaOf(ASSISTANT_NODE_SCHEMAS.search)
    expect(patch.parse({ max_properties: 2 })).toEqual({ max_properties: 2 })
    expect(patch.safeParse({ max_properties: 9 }).success).toBe(false)
  })
})

describe('diferencias', () => {
  it('lista campo a campo con etiqueta y rutas para la auditoría', () => {
    const a = defaultAssistantConfig()
    const b = assistantConfigSchema.parse({
      nodes: { scheduling: { duration_minutes: 45 }, style: { emojis: 'none' } },
    })
    expect(assistantDiff(a, b)).toEqual([
      {
        node: 'scheduling',
        field: 'duration_minutes',
        path: 'nodes.scheduling.duration_minutes',
        label: 'Duración de la visita (min)',
        before: 60,
        after: 45,
      },
      {
        node: 'style',
        field: 'emojis',
        path: 'nodes.style.emojis',
        label: 'Emojis',
        before: 'few',
        after: 'none',
      },
    ])
    expect(assistantChangedPaths(a, b)).toEqual([
      'nodes.scheduling.duration_minutes',
      'nodes.style.emojis',
    ])
    expect(assistantChangedNodes(a, b)).toEqual(['scheduling', 'style'])
    expect(assistantChangedNodes(a, a)).toEqual([])
  })
})
