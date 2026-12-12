import type { createSqlClient } from '../../src/db/client'
import type { HttpFetch } from '../../src/integrations/http'

/*
 * Doble HTTP de los 4 proveedores de IA: listado de modelos y saldo de DeepSeek con
 * la autenticación de cada uno (Bearer, x-api-key + anthropic-version, x-goog-api-key). Registra
 * cada llamada (URL y cabeceras) para comprobar que la clave nunca va en la URL.
 */

export const FAKE_KEYS = {
  deepseek: 'sk-ds-prueba-valida-AB12',
  openai: 'sk-oa-prueba-valida-CD34',
  anthropic: 'sk-ant-prueba-valida-EF56',
  gemini: 'AIza-prueba-valida-GH78',
} as const

export interface FakeCall {
  url: string
  method: string
  headers: Record<string, string>
  /** Cuerpo JSON de las llamadas de prueba de modelos (POST). */
  body?: unknown
}

/** Respuesta simulada de la llamada de prueba de un modelo (por defecto 200). */
export type FakeProbe = { status: number; body?: unknown } | 'timeout'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export function fakeAiProvidersHttp() {
  const calls: FakeCall[] = []
  const state = {
    deepseekStatus: 200,
    balance: '12.34',
    /** Por id de modelo: lo que responde la llamada de prueba (`generateContent`, etc.). */
    probes: {
      'gemini-2.5-flash': {
        status: 404,
        body: {
          error: {
            message:
              'This model models/gemini-2.5-flash is no longer available to new users. Please update your code.',
          },
        },
      },
    } as Record<string, FakeProbe>,
  }
  const fetch: HttpFetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    const headers = { ...((init?.headers as Record<string, string> | undefined) ?? {}) }
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
    calls.push({ url, method, headers, body })
    const u = new URL(url)
    if (method === 'POST') {
      const gm = /\/models\/([^/:]+):generateContent$/.exec(u.pathname)
      const model = gm
        ? decodeURIComponent(gm[1] ?? '')
        : String((body as { model?: string })?.model)
      const probe = state.probes[model]
      if (probe === 'timeout') throw new Error('plazo vencido')
      if (probe) return json(probe.status, probe.body ?? { error: { message: 'x' } })
      return json(200, { ok: true })
    }
    const bearer = headers.Authorization?.replace(/^Bearer /, '')
    if (u.host === 'api.deepseek.com') {
      if (state.deepseekStatus !== 200) return json(state.deepseekStatus, { error: 'caído' })
      if (bearer !== FAKE_KEYS.deepseek) return json(401, { error: { message: 'bad key sk-x' } })
      if (u.pathname === '/models') {
        return json(200, {
          object: 'list',
          data: [
            { id: 'deepseek-v4-pro', object: 'model', owned_by: 'deepseek' },
            { id: 'deepseek-flash', object: 'model', owned_by: 'deepseek' },
          ],
        })
      }
      if (u.pathname === '/user/balance') {
        return json(200, {
          is_available: true,
          balance_infos: [
            {
              currency: 'USD',
              total_balance: state.balance,
              granted_balance: '0.00',
              topped_up_balance: state.balance,
            },
          ],
        })
      }
    }
    if (u.host === 'api.openai.com' && u.pathname === '/v1/models') {
      if (bearer !== FAKE_KEYS.openai) return json(401, { error: 'invalid' })
      return json(200, {
        data: [
          { id: 'gpt-5-mini' },
          { id: 'gpt-4o-mini' },
          { id: 'whisper-1' },
          { id: 'text-embedding-3-small' },
          { id: 'gpt-4o-realtime-preview' },
          { id: 'dall-e-3' },
        ],
      })
    }
    if (u.host === 'api.anthropic.com' && u.pathname === '/v1/models') {
      if (headers['x-api-key'] !== FAKE_KEYS.anthropic || !headers['anthropic-version']) {
        return json(401, { type: 'error' })
      }
      const page2 = u.searchParams.get('after_id') === 'claude-opus-5-5'
      return json(200, {
        data: page2
          ? [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }]
          : [
              { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' },
              { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' },
            ],
        has_more: !page2,
        last_id: page2 ? 'claude-haiku-5-5' : 'claude-opus-5-5',
      })
    }
    if (u.host === 'generativelanguage.googleapis.com' && u.pathname === '/v1beta/models') {
      if (headers['x-goog-api-key'] !== FAKE_KEYS.gemini) return json(400, { error: 'API key' })
      return json(200, {
        models: [
          {
            name: 'models/gemini-3.8-flash',
            displayName: 'Gemini 3.8 Flash',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
          {
            name: 'models/gemini-embedding-001',
            displayName: 'Embedding',
            supportedGenerationMethods: ['embedContent'],
          },
          {
            name: 'models/gemini-2.5-flash',
            displayName: 'Gemini 2.5 Flash',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-omni-flash',
            displayName: 'Gemini Omni',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-nano-banana-2.1',
            displayName: 'Nano Banana 2.1',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/nano-banana-pro',
            displayName: 'Nano Banana',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-3.1-flash-lite',
            displayName: 'Gemini 3.1 Flash-Lite',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      })
    }
    return json(404, { error: 'no existe' })
  }
  return { fetch, calls, state }
}

/**
 * Deja la IA de la plataforma como recién migrada (sin claves, sin cadena y sin los precios que
 * crearon las pruebas): estas tablas no tienen tenant y la base de pruebas es compartida entre
 * archivos (otra prueba recibiría una cadena `llm` que no espera). Con el superusuario.
 */
export async function resetAiPlatform(su: ReturnType<typeof createSqlClient>) {
  await su`delete from public.ai_fx_rate`
  await su`delete from public.ai_routing`
  // «Modelo para imágenes» (tabla de plataforma, sin tenant).
  await su`delete from public.ai_image_routing`
  await su`update public.ai_providers
              set api_key_encrypted = null, key_last4 = null, verified_at = null,
                  last_error = null, enabled = true, base_url = null`
  await su`delete from public.ai_model_prices where verified_at is distinct from '2026-11-28' or note = 'Precio de prueba'`
}
