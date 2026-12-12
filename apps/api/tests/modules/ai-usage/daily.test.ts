import { describe, expect, it } from 'vitest'
import { cleanAttempts, dailyContributions } from '../../../src/modules/ai-usage/daily'

/* reparto del turno por (proveedor, modelo) para `ai_usage_daily`. */

const base = { tokensIn: 0, tokensOut: 0, tokensThought: 0, tokensCached: 0 }

describe('cleanAttempts', () => {
  it('tolera respuestas viejas y descarta lo que no es cifra o tipo de error conocido', () => {
    expect(cleanAttempts(undefined)).toEqual([])
    expect(cleanAttempts('x')).toEqual([])
    const [a] = cleanAttempts([
      {
        provider: 'openai',
        model: 'gpt-5-mini',
        ok: true,
        error: 'raro',
        tokens_in: -5,
        extra: 'x',
      },
    ])
    expect(a).toEqual({
      provider: 'openai',
      model: 'gpt-5-mini',
      ok: true,
      error: null,
      rounds: 0,
      tokens_in: 0,
      tokens_out: 0,
      tokens_thought: 0,
      tokens_cached: 0,
    })
    expect(cleanAttempts(Array.from({ length: 20 }, () => ({ ok: true })))).toHaveLength(8)
  })
})

describe('dailyContributions', () => {
  it('sin intentos (IA anterior): todo al proveedor/modelo del turno', () => {
    const out = dailyContributions({
      ...base,
      tokensIn: 50,
      tokensOut: 5,
      provider: '',
      model: 'fake',
      attempts: [],
      outcome: 'ok',
    })
    expect(out).toEqual([
      expect.objectContaining({
        model: 'fake',
        turns: 1,
        backupTurns: 0,
        failedTurns: 0,
        tokensIn: 50,
      }),
    ])
  })

  it('un solo intento correcto: sin respaldo', () => {
    const [c] = dailyContributions({
      ...base,
      provider: 'deepseek',
      model: 'deepseek-flash',
      attempts: cleanAttempts([
        { provider: 'deepseek', model: 'deepseek-flash', ok: true, tokens_in: 10 },
      ]),
      outcome: 'ok',
    })
    expect(c).toMatchObject({ turns: 1, backupTurns: 0, tokensIn: 10 })
  })

  it('respaldo: el intento fallido suma sus tokens a su modelo y el turno va al que respondió', () => {
    const out = dailyContributions({
      ...base,
      provider: 'openai',
      model: 'gpt-5-mini',
      attempts: cleanAttempts([
        {
          provider: 'deepseek',
          model: 'deepseek-flash',
          ok: false,
          error: 'timeout',
          tokens_in: 30,
        },
        { provider: 'openai', model: 'gpt-5-mini', ok: true, tokens_in: 70, tokens_out: 9 },
      ]),
      outcome: 'ok',
    })
    expect(out).toEqual([
      expect.objectContaining({ provider: 'deepseek', turns: 0, backupTurns: 0, tokensIn: 30 }),
      expect.objectContaining({ provider: 'openai', turns: 1, backupTurns: 1, tokensIn: 70 }),
    ])
  })

  it('ningún modelo respondió: el turno cuenta como fallido en el último intento', () => {
    const out = dailyContributions({
      ...base,
      provider: 'openai',
      model: 'gpt-5-mini',
      attempts: cleanAttempts([
        { provider: 'deepseek', model: 'deepseek-flash', ok: false, error: 'auth' },
        { provider: 'openai', model: 'gpt-5-mini', ok: false, error: 'rate_limit' },
      ]),
      outcome: 'fallback',
    })
    expect(out[1]).toMatchObject({ provider: 'openai', turns: 1, failedTurns: 1, backupTurns: 1 })
  })

  it('intentos sin tokens: el total del turno va al eslabón final', () => {
    const [c] = dailyContributions({
      ...base,
      tokensIn: 400,
      tokensOut: 20,
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      attempts: cleanAttempts([{ provider: 'gemini', model: 'gemini-3.8-flash', ok: true }]),
      outcome: 'ok',
    })
    expect(c).toMatchObject({ tokensIn: 400, tokensOut: 20 })
  })
})
