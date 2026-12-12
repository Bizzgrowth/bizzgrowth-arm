import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Servidor HTTP falso para pruebas (servicio de IA, web interna…): escucha en 127.0.0.1 con
 * puerto aleatorio, registra cada petición y responde con el manejador de su ruta.
 *   const ai = await startHttpMock({ 'POST /dashboard/sql': () => ({ status: 200, json: {...} }) })
 *   buildIntApp({ AI_SERVICE_URL: ai.url })
 */
export interface MockCall {
  method: string
  path: string
  /** Parámetros de la URL (`?q=…&layer=…`). */
  query: URLSearchParams
  headers: IncomingMessage['headers']
  body: unknown
}

export interface MockReply {
  status?: number
  json?: unknown
  text?: string
  contentType?: string
}

export type MockHandler = (call: MockCall) => MockReply | Promise<MockReply>

export async function startHttpMock(initial: Record<string, MockHandler> = {}) {
  const handlers = new Map(Object.entries(initial))
  const calls: MockCall[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    let body: unknown = raw
    try {
      body = raw ? JSON.parse(raw) : null
    } catch {
      body = raw
    }
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    const query = new URLSearchParams((req.url ?? '').split('?')[1] ?? '')
    const call: MockCall = { method: req.method ?? 'GET', path, query, headers: req.headers, body }
    calls.push(call)
    const handler = handlers.get(`${call.method} ${path}`)
    const reply: MockReply = handler ? await handler(call) : { status: 404, text: 'no encontrado' }
    const payload = reply.json !== undefined ? JSON.stringify(reply.json) : (reply.text ?? '')
    res.writeHead(reply.status ?? 200, {
      'Content-Type':
        reply.contentType ?? (reply.json !== undefined ? 'application/json' : 'text/plain'),
    })
    res.end(payload)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    on(route: string, handler: MockHandler) {
      handlers.set(route, handler)
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export type HttpMock = Awaited<ReturnType<typeof startHttpMock>>
