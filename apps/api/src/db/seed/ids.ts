import { createHash } from 'node:crypto'

/**
 * UUID determinista (formato v5) a partir de una clave legible. Hace el seed idempotente:
 * la misma clave produce siempre el mismo id, y las inserciones usan ON CONFLICT DO NOTHING.
 */
export function seedId(key: string): string {
  const h = createHash('sha256').update(`inmobiliaria-seed:${key}`).digest().subarray(0, 16)
  h.writeUInt8((h.readUInt8(6) & 0x0f) | 0x50, 6)
  h.writeUInt8((h.readUInt8(8) & 0x3f) | 0x80, 8)
  const hex = h.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** SHA-256 hex (64) — para claves API de ejemplo inutilizables. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
