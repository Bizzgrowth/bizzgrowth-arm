import { type HttpFetch, readLimited, request } from '../http'
import { type MediaRef, ProviderError } from './types'

/*
 * B7: descarga de la multimedia entrante de Evolution con tope. Un documento que el
 * remitente declara `image/*` (o cualquier adjunto) se descargaba ENTERO en memoria (base64) antes
 * de mirar su tamaño. Ahora el tamaño declarado se valida ANTES de pedirle el archivo a Evolution
 * y la descarga se corta en cuanto pasa el máximo, con un error claro.
 */

/** Tope de una multimedia entrante (bytes); más grande no se descarga. */
export const MEDIA_DOWNLOAD_MAX_BYTES = 25 * 1024 * 1024

const MB = 1024 * 1024
const tooBig = () =>
  new ProviderError(
    'unsupported',
    `La multimedia supera el máximo permitido (${MEDIA_DOWNLOAD_MAX_BYTES / MB} MB)`,
  )

/** `fileLength` de Baileys: número, texto o Long `{ low, high }`. */
export function declaredSize(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw
  if (typeof raw === 'string' && /^\d{1,15}$/.test(raw)) return Number(raw)
  if (raw && typeof raw === 'object' && 'low' in raw) {
    const { low, high } = raw as { low?: unknown; high?: unknown }
    if (typeof low === 'number')
      return (typeof high === 'number' ? high * 2 ** 32 : 0) + (low >>> 0)
  }
  return undefined
}

/** Pide el archivo (JSON con `base64`) validando el tamaño declarado y acotando la descarga. */
export async function fetchEvolutionMedia(
  fetchFn: HttpFetch,
  url: string,
  apikey: string,
  ref: MediaRef,
): Promise<Record<string, unknown>> {
  if (ref.size !== undefined && ref.size > MEDIA_DOWNLOAD_MAX_BYTES) throw tooBig()
  let res: Response
  try {
    res = await request(fetchFn, 'Evolution API', url, {
      method: 'POST',
      headers: { apikey },
      json: { message: { key: { id: ref.id } }, convertToMp4: false },
      timeoutMs: 60_000,
    })
  } catch (err) {
    throw new ProviderError('upstream', err instanceof Error ? err.message : String(err), 0)
  }
  if (!res.ok) throw new ProviderError('upstream', `Evolution API ${res.status}`, res.status)
  // Base64 pesa 4/3 del archivo, más el envoltorio JSON.
  const raw = await readLimited(res, Math.ceil((MEDIA_DOWNLOAD_MAX_BYTES * 4) / 3) + 4096, tooBig)
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(raw))
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  } catch {
    throw new ProviderError('upstream', 'Evolution devolvió una multimedia ilegible')
  }
}
