import type { PublicApiOperation } from './public-api-types'

/*
 * Ejemplos listos para copiar (curl y JavaScript) de cada operación pública. Los usan la
 * referencia del panel (Configuración › API keys › Documentación) y el documento OpenAPI
 * (`x-codeSamples`), así ambos muestran exactamente lo mismo.
 */

/** Id de ejemplo para los parámetros de ruta (`{id}`). */
export const PUBLIC_API_SAMPLE_ID = '00000000-0000-4000-8000-000000000000'

/** Variable de entorno con la API key en los ejemplos. */
export const PUBLIC_API_KEY_ENV = 'INMO_API_KEY'

/** Ruta del ejemplo: parámetros reemplazados y la consulta de ejemplo de las listas. */
export function publicApiSamplePath(op: PublicApiOperation): string {
  const path = op.path.replace(/\{[^}]+\}/g, PUBLIC_API_SAMPLE_ID)
  // Sin `URLSearchParams`: contracts compila sin los tipos de Node ni del navegador. Las comas
  // de las listas (`status=new,qualified`) se dejan legibles.
  const query = Object.entries(op.queryExample ?? {})
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v).replaceAll('%2C', ',')}`)
    .join('&')
  return query ? `${path}?${query}` : path
}

const json = (value: unknown) => JSON.stringify(value)
/** JSON indentado dentro del objeto de opciones de `fetch` (legible en la documentación). */
const pretty = (value: unknown) => JSON.stringify(value, null, 2).split('\n').join('\n  ')

/** `curl` con la clave en `$INMO_API_KEY` (`apiKey` = una clave real para probarla ya). */
export function publicApiCurl(op: PublicApiOperation, base: string, apiKey?: string): string {
  const url = `${base}${publicApiSamplePath(op)}`
  const auth = apiKey ?? `$${PUBLIC_API_KEY_ENV}`
  const lines = [
    op.method === 'GET' ? `curl "${url}"` : `curl -X ${op.method} "${url}"`,
    `  -H "Authorization: Bearer ${auth}"`,
  ]
  if (op.body) {
    lines.push('  -H "Content-Type: application/json"')
    // Comillas simples del shell: un apóstrofo del ejemplo se escribe '\''.
    lines.push(`  -d '${json(op.example ?? {}).replaceAll("'", "'\\''")}'`)
  }
  return lines.join(' \\\n')
}

/** `fetch` (Node 18+ o navegador del servidor del cliente), con manejo del error uniforme. */
export function publicApiFetch(op: PublicApiOperation, base: string): string {
  const url = `${base}${publicApiSamplePath(op)}`
  const headers = [`    Authorization: \`Bearer \${process.env.${PUBLIC_API_KEY_ENV}}\`,`]
  if (op.body) headers.push(`    'Content-Type': 'application/json',`)
  const options = [
    ...(op.method === 'GET' ? [] : [`  method: '${op.method}',`]),
    '  headers: {',
    ...headers,
    '  },',
    ...(op.body ? [`  body: JSON.stringify(${pretty(op.example ?? {})}),`] : []),
  ]
  return [
    `const res = await fetch('${url}', {`,
    ...options,
    '})',
    'const { success, data, error } = await res.json()',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es el texto del ejemplo para el cliente
    'if (!success) throw new Error(`${error.code}: ${error.message}`)',
    'console.log(data)',
  ].join('\n')
}
