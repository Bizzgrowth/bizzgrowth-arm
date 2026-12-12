import { describe, expect, it } from 'vitest'
import type { HttpFetch } from '../../../src/integrations/http'
import { GEMINI_NOT_CHAT } from '../../../src/modules/ai-providers/catalog'
import { probeModel, verifyModels } from '../../../src/modules/ai-providers/verify'

const res = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('filtro de modelos de Gemini que no son de texto', () => {
  it.each([
    'gemini-3.1-flash-image',
    'nano-banana-pro',
    'lyria-3',
    'gemini-3.1-flash-tts',
    'gemini-3.5-transcribe',
    'gemini-robotics-er',
    'gemini-3-computer-use',
    'gemini-omni-flash',
    'antigravity-x',
    'deep-research-pro',
    'gemma-3-27b',
    'genie-3',
    'gemini-decision-1',
  ])('%s queda fuera', (id) => {
    expect(GEMINI_NOT_CHAT.test(id)).toBe(true)
  })
  it.each([
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-3.1-pro-preview',
    'gemini-flash-latest',
    'gemini-4-carbon',
    'gemini-2.5-flash',
  ])('%s entra', (id) => {
    expect(GEMINI_NOT_CHAT.test(id)).toBe(false)
  })
})

describe('probeModel', () => {
  const KEY = 'AIza-clave-secreta-0000'
  it('200 → disponible', async () => {
    const f: HttpFetch = async () => res(200, { candidates: [] })
    expect(await probeModel(f, 'gemini', 'gemini-3.5-flash-lite', KEY)).toEqual({ available: true })
  })
  it('404 «no longer available» → no disponible con motivo', async () => {
    const f: HttpFetch = async () =>
      res(404, { error: { message: 'models/x is no longer available to new users' } })
    expect(await probeModel(f, 'gemini', 'gemini-2.5-pro', KEY)).toEqual({
      available: false,
      reason: 'Google Gemini ya no lo ofrece a cuentas nuevas',
    })
  })
  it('400 Interactions API → no disponible', async () => {
    const f: HttpFetch = async () =>
      res(400, { error: { message: 'This model only supports Interactions API' } })
    const r = await probeModel(f, 'gemini', 'gemini-omni-x', KEY)
    expect(r.available).toBe(false)
    expect(r.reason).toMatch(/Interactions/)
  })
  it('plazo vencido o red caída → no se pudo verificar', async () => {
    const f: HttpFetch = async () => {
      throw new Error('timeout')
    }
    const r = await probeModel(f, 'openai', 'gpt-5-mini', KEY)
    expect(r.available).toBeUndefined()
    expect(r.reason).toMatch(/No se pudo verificar/)
  })
  it('429 → no se pudo verificar; el motivo nunca lleva la clave', async () => {
    const limit: HttpFetch = async () => res(429, {})
    expect((await probeModel(limit, 'anthropic', 'claude-x', KEY)).available).toBeUndefined()
    const echo: HttpFetch = async () => res(400, { error: { message: `bad key ${KEY} here` } })
    const r = await probeModel(echo, 'deepseek', 'm', KEY)
    expect(r.reason).not.toContain(KEY)
    expect(r.reason).toContain('***')
  })
})

describe('verifyModels', () => {
  it('prueba de 5 en 5 como máximo y conserva el orden', async () => {
    let live = 0
    let peak = 0
    const f: HttpFetch = async () => {
      live++
      peak = Math.max(peak, live)
      await new Promise((r) => setTimeout(r, 5))
      live--
      return res(200, {})
    }
    const models = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, label: `m${i}` }))
    const out = await verifyModels(f, 'gemini', 'k-0123456789', models)
    expect(out.map((m) => m.id)).toEqual(models.map((m) => m.id))
    expect(out.every((m) => m.available === true)).toBe(true)
    expect(peak).toBeLessThanOrEqual(5)
    expect(peak).toBeGreaterThan(1)
  })
})
