import {
  type AssistantConfig,
  type AssistantState,
  type AssistantTestChatResult,
  type AssistantVersionSummary,
  assistantChangedNodes,
  defaultAssistantConfig,
  publicSettingsSchema,
  type Tenant,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import { vi } from 'vitest'

/*
 * Ayudantes de las pruebas del módulo Asistente: estado del borrador/publicada, versiones,
 * respuesta del chat de prueba y el ancho de pantalla simulado (lista móvil o lienzo).
 */

export const ADMIN = { id: '1b6f0d3c-6a2e-4f1d-8c3b-5e7a9d2c4f01', fullName: 'Laura Restrepo' }
export const OTHER = { id: '2c7a1e4d-7b3f-4a2e-9d4c-6f8b0e3d5a02', fullName: 'Carlos Gómez' }

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export function version(
  number: number,
  overrides: Partial<AssistantVersionSummary> = {},
): AssistantVersionSummary {
  return {
    id: uuid(number),
    number,
    note: `Nota de la versión ${number}`,
    source: number === 1 ? 'seed' : 'publish',
    restoredFromId: null,
    restoredFromNumber: null,
    createdBy: number === 1 ? null : ADMIN,
    createdAt: '2026-11-20T15:00:00.000Z',
    isPublished: false,
    ...overrides,
  }
}

export function makeState({
  draft = defaultAssistantConfig(),
  published = defaultAssistantConfig(),
  revision = 4,
  publishedNumber = 3,
}: {
  draft?: AssistantConfig
  published?: AssistantConfig
  revision?: number
  publishedNumber?: number
} = {}): AssistantState {
  return {
    draft,
    draftRevision: revision,
    draftBaseVersionId: uuid(publishedNumber),
    draftUpdatedAt: '2026-11-22T10:00:00.000Z',
    draftUpdatedBy: ADMIN,
    published: version(publishedNumber, { isPublished: true }),
    changedNodes: assistantChangedNodes(published, draft),
    notices: [],
  }
}

export function testChatResult(response: string): AssistantTestChatResult {
  return {
    response,
    privacyNotice: 'Aviso de privacidad de prueba',
    voice: null,
    media: [],
    fallback: false,
    historyCount: 2,
    trace: {
      version: { id: null, number: null, mode: 'draft' },
      simulated: true,
      tools: [
        { name: 'buscar_propiedades', success: true, durationMs: 300, summary: '2 propiedades' },
      ],
      rag: { chunks: 2, bestScore: 0.71, documents: ['Requisitos.pdf'] },
      filter: { masked: 1, kinds: ['phone'], blockedSentences: 0 },
      usage: {
        model: 'gemini-x',
        tokensIn: 1200,
        tokensOut: 80,
        tokensThought: 0,
        tokensCached: 0,
        rounds: 2,
        toolCalls: 1,
        deadlineHit: false,
      },
      wouldEscalate: false,
      warnings: [],
      durationMs: 1500,
    },
    turnTrace: {
      id: '0b8a8a4e-0000-4000-8000-0000000000aa',
      outcome: 'replied',
      reason: null,
      durationMs: 1500,
      steps: [
        {
          tool: 'buscar_propiedades',
          step: 'search_properties',
          ok: true,
          ms: 300,
          summary: 'zona: Laureles · 2 resultados',
        },
      ],
      reasoning: 'Busca arriendo en Laureles: miro el catálogo antes de responder.',
      createdAt: '2026-11-22T10:00:00.000Z',
    },
  }
}

export function tenantFixture(botEnabled = true): Tenant {
  const now = '2026-11-07T15:00:00.000Z'
  return {
    id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c00',
    name: 'Inmobiliaria Sol',
    slug: 'sol',
    logoUrl: null,
    logoSourceUrl: null,
    logoCrop: null,
    plan: 'esencial',
    botPrompt: null,
    settings: tenantSettingsSchema.parse({ bot_enabled: botEnabled }),
    publicSettings: publicSettingsSchema.parse({}),
    publicCatalogUrl: 'https://app.test/p/sol',
    createdAt: now,
    updatedAt: now,
  }
}

/** Ancho simulado: `wide` = ≥ 1024 px (lienzo); `docked` = ≥ 1280 px (chat al lado). */
export function mockViewport({ wide = false, docked = false, mobile = false } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches:
        query === '(min-width: 1024px)'
          ? wide
          : query === '(min-width: 1280px)'
            ? docked
            : query === '(max-width: 639px)'
              ? mobile
              : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })),
  )
  // Sin tiempo real en las pruebas.
  vi.stubGlobal('EventSource', undefined)
}
