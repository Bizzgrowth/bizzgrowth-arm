import { ok } from '@inmobiliaria/contracts'
import { retrieveKnowledge } from '../../assistant/knowledge'
import { assertTenant } from '../auth'
import * as s from '../schemas'
import { type BotRouteContext, type BotRouter, jsonBody, parse } from './shared'

/*
 * `search-knowledge` (LECTURA): la herramienta `buscar_conocimiento` del Empleado IA. La
 * misma búsqueda HÍBRIDA del turno (`retrieveKnowledge`: significado + palabras con RRF) sobre los
 * documentos `ready`, propios (RLS del bot) y visibles para el Empleado IA, con cada fragmento ya
 * filtrado (`redactKnowledge`: datos privados y cifras internas enmascarados). El modelo solo
 * elige la CONSULTA; la precisión, los fragmentos y el tope de texto los pone el servicio de IA con
 * la configuración del turno (nodo Conocimiento, también la del borrador en el chat de prueba),
 * acotados aquí a los rangos del nodo. Sin documentos o con el nodo apagado responde vacío.
 */

export function registerKnowledgeRoutes(r: BotRouter, ctx: BotRouteContext) {
  r.post('/search-knowledge', async (c) => {
    const body = parse(s.searchKnowledgeSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const found = await retrieveKnowledge(
      { ai: ctx.deps.integrations.ai, run: (fn) => ctx.run(body.tenant_id, fn) },
      body.tenant_id,
      body.query,
      {
        enabled: true,
        precision: body.precision,
        top_k: body.top_k,
        max_context_chars: body.max_context_chars,
      },
    )
    const used = found.chunks.filter((ch) => ch.used)
    return c.json(
      ok({
        found: used.length,
        context: found.context,
        fragments: used.map((ch) => ({ document: ch.documentName, content: ch.content })),
      }),
    )
  })
}
