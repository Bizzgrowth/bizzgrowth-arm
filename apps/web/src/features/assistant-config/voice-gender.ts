import type { VoiceGender } from '@inmobiliaria/contracts'

/*
 * Género probable del nombre con que se presenta el Empleado IA (nodo Bienvenida), para
 * avisar si la voz elegida no coincide («Camila» con voz masculina). Es una pista, nunca bloquea.
 */

const FEMALE = new Set([
  'sofia',
  'valentina',
  'camila',
  'daniela',
  'maria',
  'laura',
  'carmen',
  'luz',
])
const MALE = new Set(['camilo', 'mateo', 'juan', 'carlos', 'andres', 'daniel', 'david', 'jose'])

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

export function nameGender(name: string | null | undefined): VoiceGender {
  const first = plain((name ?? '').trim().split(/\s+/)[0] ?? '')
  if (!first) return 'unknown'
  if (FEMALE.has(first)) return 'female'
  if (MALE.has(first)) return 'male'
  if (first.endsWith('a')) return 'female'
  if (first.endsWith('o')) return 'male'
  return 'unknown'
}

/** Voces elegidas cuyo género no coincide con el del nombre (vacío = nada que advertir). */
export function mismatchedVoices(
  persona: string | null | undefined,
  voices: readonly { name: string; gender: VoiceGender }[],
): string[] {
  const g = nameGender(persona)
  if (g === 'unknown') return []
  return voices.filter((v) => v.gender !== 'unknown' && v.gender !== g).map((v) => v.name)
}
