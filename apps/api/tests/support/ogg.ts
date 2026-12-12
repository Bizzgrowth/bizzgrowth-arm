/** OGG/Opus mínimo cuya última página dice `seconds` de duración (lo lee `oggDurationSeconds`). */
export function oggOf(seconds: number): Uint8Array {
  const head = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24), Buffer.from('OpusHead')])
  const last = Buffer.concat([
    Buffer.from('OggS'),
    Buffer.alloc(2),
    Buffer.alloc(8),
    Buffer.alloc(20),
  ])
  last.writeBigInt64LE(BigInt(seconds * 48_000), 6)
  return new Uint8Array(Buffer.concat([head, Buffer.alloc(40), last]))
}
