import { describe, expect, it } from 'vitest'
import type { AgentRunResult } from '../../../src/integrations/ai/client'
import { classifyAiFailure } from '../../../src/modules/ai-alerts/classify'
import { failureMessage, recoveryMessage } from '../../../src/modules/ai-alerts/messages'
import type { AgentTurnOutcome } from '../../../src/modules/assistant/agent-request'

/* tipo y motivo de la falla de la IA (lista de intentos) y textos de los avisos. */

const result = (r: Partial<AgentRunResult>): AgentRunResult => ({
  reply_text: '',
  media: [],
  actions_performed: [],
  escalated: false,
  context_update: null,
  usage: null,
  skipped_reason: null,
  fallback: true,
  ...r,
})
const outcome = (o: Partial<AgentTurnOutcome>): AgentTurnOutcome => ({
  result: null,
  failure: null,
  timedOut: false,
  durationMs: 10,
  ...o,
})
const attempts = (...errors: (string | null)[]) => ({
  tokens_in: 0,
  tokens_out: 0,
  model: 'm',
  attempts: errors.map((error, i) => ({
    provider: ['deepseek', 'openai', 'anthropic', 'gemini'][i] ?? 'x',
    model: `modelo-${i + 1}`,
    ok: error === null,
    error: error as never,
  })),
})

describe('classifyAiFailure', () => {
  it('respondió (aunque vacío) → no es falla', () => {
    expect(classifyAiFailure(outcome({ result: result({ fallback: false }) }))).toBeNull()
  })

  it('todos sin saldo → rate_limit; todas las claves malas → auth; mezcla → providers_down', () => {
    expect(
      classifyAiFailure(
        outcome({ result: result({ usage: attempts('rate_limit', 'rate_limit') }) }),
      )?.kind,
    ).toBe('rate_limit')
    expect(classifyAiFailure(outcome({ result: result({ usage: attempts('auth') }) }))?.kind).toBe(
      'auth',
    )
    const mixed = classifyAiFailure(
      outcome({
        result: result({ usage: attempts('server', 'timeout', 'connection', 'bad_request') }),
      }),
    )
    expect(mixed?.kind).toBe('providers_down')
    expect(mixed?.reason).toBe(
      [
        'Intentos fallidos:',
        '1) DeepSeek · modelo-1: caído',
        '2) OpenAI · modelo-2: tardó demasiado',
        '3) Anthropic (Claude) · modelo-3: sin conexión',
        '4) Google Gemini · modelo-4: petición rechazada',
      ].join('\n'),
    )
    expect(mixed?.summary).toMatch(/^DeepSeek · modelo-1: caído; OpenAI/)
  })

  it('plazo vencido (de la API o de la IA), sin configurar y sin intentos', () => {
    expect(classifyAiFailure(outcome({ timedOut: true, failure: 'x' }))?.kind).toBe('deadline')
    expect(
      classifyAiFailure(
        outcome({
          result: result({ skipped_reason: 'deadline_exceeded', usage: attempts('timeout') }),
        }),
      ),
    ).toMatchObject({
      kind: 'deadline',
      summary: 'DeepSeek · modelo-1: tardó demasiado (plazo vencido)',
    })
    expect(
      classifyAiFailure(outcome({ failure: 'Servicio de IA: AI_NOT_CONFIGURED' })),
    ).toMatchObject({
      kind: 'not_configured',
      reason: 'La IA no está configurada en el servidor: no hay ningún proveedor con clave.',
    })
    expect(classifyAiFailure(outcome({ failure: 'Servicio de IA: sin respuesta' }))?.kind).toBe(
      'unavailable',
    )
    expect(classifyAiFailure(outcome({ result: result({}) }))?.kind).toBe('unavailable')
  })
})

describe('textos de los avisos', () => {
  const link = 'https://panel.test/bandeja'
  it('falla: conteo, rango de horas en la zona de la inmobiliaria y enlace; sin datos del cliente', () => {
    const m = failureMessage({
      tenantName: 'Bizzgrowth ARM',
      timezone: 'America/Bogota',
      count: 3,
      from: new Date('2026-11-28T20:02:00Z'),
      to: new Date('2026-11-28T20:10:00Z'),
      reason: 'Intentos fallidos:\n1) DeepSeek · deepseek-flash: sin saldo o límite de uso',
      link,
    })
    expect(m.text).toBe(
      [
        '⚠️ La IA de Bizzgrowth ARM no respondió 3 mensajes (15:02–15:10).',
        'Intentos fallidos:',
        '1) DeepSeek · deepseek-flash: sin saldo o límite de uso',
        `Atiéndelos en la Bandeja: ${link}`,
      ].join('\n'),
    )
    expect(m.html).toContain('Bizzgrowth ARM')
  })

  it('recuperación', () => {
    const m = recoveryMessage({
      tenantName: 'Bizzgrowth ARM',
      timezone: 'America/Bogota',
      total: 1,
      since: new Date('2026-11-28T20:02:00Z'),
      at: new Date('2026-11-28T20:30:00Z'),
      link,
    })
    expect(m.text).toContain('✅ La IA de Bizzgrowth ARM volvió a responder (15:30).')
    expect(m.text).toContain('Desde las 15:02 quedaron 1 mensaje sin respuesta.')
  })
})
