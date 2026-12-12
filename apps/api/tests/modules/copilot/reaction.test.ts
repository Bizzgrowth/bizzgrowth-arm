import { describe, expect, it } from 'vitest'
import { reactionVote } from '../../../src/modules/copilot/reaction'

// qué reacciones valen como SÍ / NO sobre el resumen del copiloto.
describe('reactionVote', () => {
  it('por defecto: 👍 (con cualquier tono de piel), ✅, ✔️ y 👌 = SÍ', () => {
    for (const e of ['👍', '👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿', '✅', '✔️', '✔', '👌']) {
      expect(reactionVote(e), e).toBe('yes')
    }
  })
  it('por defecto: 👎 (con tonos), ❌ y 🚫 = NO', () => {
    for (const e of ['👎', '👎🏻', '👎🏿', '❌', '🚫']) expect(reactionVote(e), e).toBe('no')
  })
  it('otros emojis o vacío = nada', () => {
    for (const e of ['❤️', '😂', '🙏', '', null, undefined]) expect(reactionVote(e)).toBeNull()
  })
  it('Con la lista de la inmobiliaria', () => {
    const cfg = { yes: ['🔥'], no: ['🛑'], asReaction: true, asMessage: true }
    expect(reactionVote('🔥', cfg)).toBe('yes')
    expect(reactionVote('🛑', cfg)).toBe('no')
    expect(reactionVote('👍', cfg)).toBeNull()
  })
})
