import { describe, expect, it } from 'vitest'
import {
  COPILOT_CONFIRM_SUGGESTED,
  confirmEmojiHint,
  copilotConfirmConfigSchema,
  defaultCopilotConfirmConfig,
  emojiKey,
  emojiVote,
  isOnlyEmojis,
  isSingleEmoji,
} from '../src/copilot-confirm'

// COPILOTO-REGLAS B7: emojis que confirman / cancelan, por inmobiliaria.
const DEF = defaultCopilotConfirmConfig()

describe('qué es un emoji', () => {
  it('uno solo: pictogramas, con tono, con variación, banderas y secuencias ZWJ', () => {
    for (const e of ['👍', '👍🏽', '✔️', '✔', '✅', '🚫', '🇨🇴', '👨‍👩‍👧', '🔥', '❤️']) {
      expect(isSingleEmoji(e), e).toBe(true)
    }
  })
  it('texto, números, keycaps, vacíos o varios no', () => {
    for (const e of ['si', 'ok', '1', '#', '1️⃣', '', ' ', '👍👍', '👍 👎', 'sí👍']) {
      expect(isSingleEmoji(e), e).toBe(false)
    }
  })
  it('mensaje de solo emojis (con espacios y repeticiones)', () => {
    expect(isOnlyEmojis('👍')).toBe(true)
    expect(isOnlyEmojis(' 👍 👍🏾 ')).toBe(true)
    expect(isOnlyEmojis('sí 👍')).toBe(false)
    expect(isOnlyEmojis('1')).toBe(false)
    expect(isOnlyEmojis('')).toBe(false)
  })
  it('el tono de piel y U+FE0F no cambian el emoji', () => {
    expect(emojiKey('👍🏿')).toBe(emojiKey('👍'))
    expect(emojiKey('✔️')).toBe(emojiKey('✔'))
  })
  it('todos los sugeridos son emojis válidos', () => {
    for (const e of [...COPILOT_CONFIRM_SUGGESTED.yes, ...COPILOT_CONFIRM_SUGGESTED.no]) {
      expect(isSingleEmoji(e), e).toBe(true)
    }
  })
})

describe('emojiVote', () => {
  it('por defecto: 👍 ✅ ✔️ 👌 (cualquier tono) = SÍ; 👎 ❌ 🚫 = NO', () => {
    for (const e of ['👍', '👍🏻', '👍🏿', '✅', '✔️', '✔', '👌', '👌🏽']) {
      expect(emojiVote(e, DEF), e).toBe('yes')
    }
    for (const e of ['👎', '👎🏾', '❌', '🚫']) expect(emojiVote(e, DEF), e).toBe('no')
  })
  it('repetido o con espacios vale; mezclado, con texto o fuera de la lista no', () => {
    expect(emojiVote('👍👍', DEF)).toBe('yes')
    expect(emojiVote(' 👍 👍🏽 ', DEF)).toBe('yes')
    for (const t of ['👍👎', 'sí 👍', '❤️', '🔥', '', 'no']) expect(emojiVote(t, DEF), t).toBeNull()
  })
  it('usa la lista configurada', () => {
    const cfg = { ...DEF, yes: ['🔥'], no: ['🛑'] }
    expect(emojiVote('🔥', cfg)).toBe('yes')
    expect(emojiVote('🛑', cfg)).toBe('no')
    expect(emojiVote('👍', cfg)).toBeNull()
  })
})

describe('copilotConfirmConfigSchema', () => {
  const parse = (patch: Record<string, unknown>) =>
    copilotConfirmConfigSchema.safeParse({ ...DEF, ...patch })
  it('acepta los valores por defecto y listas vacías', () => {
    expect(parse({}).success).toBe(true)
    expect(parse({ yes: [], no: [] }).success).toBe(true)
  })
  it('quita el tono de piel y los repetidos', () => {
    const r = parse({ yes: ['👍🏽', '👍', '✔️', '✔'] })
    expect(r.success && r.data.yes).toEqual(['👍', '✔️'])
  })
  it('rechaza texto, números, más de 10 y el mismo emoji en las dos listas', () => {
    expect(parse({ yes: ['si'] }).success).toBe(false)
    expect(parse({ yes: ['1'] }).success).toBe(false)
    expect(parse({ yes: [...COPILOT_CONFIRM_SUGGESTED.yes, '😀'] }).success).toBe(false)
    const both = parse({ no: ['👍🏿'] })
    expect(both.success).toBe(false)
    expect(both.error?.issues[0]?.message).toContain('no puede confirmar y cancelar a la vez')
  })
})

describe('confirmEmojiHint (lo que dice el resumen)', () => {
  it('según el chat y las vías encendidas', () => {
    expect(confirmEmojiHint(DEF, false)).toBe('También vale reaccionar o responder con 👍 o 👎.')
    expect(confirmEmojiHint(DEF, true)).toBe(
      'También vale reaccionar con 👍 o 👎, o responder citándolo solo con el emoji.',
    )
    expect(confirmEmojiHint({ ...DEF, asMessage: false }, true)).toBe(
      'También vale reaccionar con 👍 o 👎 a este mensaje.',
    )
    expect(confirmEmojiHint({ ...DEF, asReaction: false }, true)).toBe(
      'También vale responder con 👍 o 👎 citándolo.',
    )
    expect(confirmEmojiHint({ ...DEF, asReaction: false, asMessage: false }, true)).toBe('')
  })
  it('solo una lista con emojis: muestra ese', () => {
    expect(confirmEmojiHint({ ...DEF, no: [] }, false)).toBe(
      'También vale reaccionar o responder con 👍.',
    )
    expect(confirmEmojiHint({ ...DEF, yes: [], no: [] }, false)).toBe('')
  })
})
