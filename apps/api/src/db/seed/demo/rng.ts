import { createHash } from 'node:crypto'

/** Generador pseudoaleatorio determinista (mulberry32) sembrado con una clave de texto. */
export interface Rng {
  /** Decimal en [0, 1). */
  next(): number
  /** Entero en [min, max] (ambos incluidos). */
  int(min: number, max: number): number
  pick<T>(items: readonly T[]): T
  /** Elige según pesos relativos. */
  weighted<T>(items: readonly (readonly [T, number])[]): T
  chance(p: number): boolean
}

export function createRng(key: string): Rng {
  let a = createHash('sha256').update(`inmobiliaria-demo:${key}`).digest().readUInt32LE(0)
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  return {
    next,
    int,
    pick: <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T,
    weighted: <T>(items: readonly (readonly [T, number])[]): T => {
      const total = items.reduce((s, [, w]) => s + w, 0)
      let r = next() * total
      for (const [item, w] of items) {
        r -= w
        if (r < 0) return item
      }
      return (items[items.length - 1] as readonly [T, number])[0]
    },
    chance: (p: number) => next() < p,
  }
}
