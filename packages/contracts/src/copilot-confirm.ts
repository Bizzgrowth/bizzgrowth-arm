import { z } from 'zod'
import { isoDateTimeSchema } from './common'

/*
 * «CONFIRMAR CON EMOJIS» del copiloto del equipo, por inmobiliaria (COPILOTO-REGLAS.md B7).
 * Qué emojis valen como SÍ y cuáles como NO sobre el resumen de una propuesta, y por qué vía:
 *   - como REACCIÓN sobre el resumen (`reaction.ts`);
 *   - como MENSAJE de respuesta que es SOLO ese emoji (con o sin la mención a la línea, espacios o
 *     repeticiones «👍👍»): mismas reglas que el SÍ/NO escrito (`turn.ts` + `yes-binding.ts`).
 * Un tono de piel o el selector de variación (U+FE0F) no cambian el emoji: 👍🏽 = 👍, ✔️ = ✔.
 * Se guarda en `message_formats` (kind `copilot_confirm`); sin fila = valores por defecto.
 *
 *   GET /v1/tenant/copilot/confirm → CopilotConfirmState   (settings:manage)
 *   PUT /v1/tenant/copilot/confirm   CopilotConfirmConfig → CopilotConfirmState («Restaurar» =
 *                                    guardar `defaultCopilotConfirmConfig()`)
 */

/** Máximo de emojis por lista. */
export const COPILOT_CONFIRM_MAX_EMOJIS = 10

/** Sugeridos del panel (paleta corta; también se puede escribir o pegar cualquier otro emoji). */
export const COPILOT_CONFIRM_SUGGESTED = {
  yes: ['👍', '✅', '✔️', '👌', '🙌', '👏', '🔥', '💯', '🆗', '🤝'],
  no: ['👎', '❌', '🚫', '✋', '🛑', '⛔', '🙅', '✖️'],
} as const

const TONES_AND_VARIANTS = /[\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{FE0E}]/gu
const SKIN_TONES = /[\u{1F3FB}-\u{1F3FF}]/gu
/** Caracteres que forman un emoji (pictograma, tono, banderas, ZWJ, variación, keycap, etiquetas). */
const EMOJI_CHARS =
  /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[‍️︎⃣]|[\u{E0020}-\u{E007F}])+$/u
const HAS_PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u

/** Clave para comparar: sin tonos de piel ni selectores de variación (👍🏽 → 👍, ✔️ → ✔). */
export const emojiKey = (emoji: string) => emoji.replace(TONES_AND_VARIANTS, '').trim()

/** Forma que se guarda y se muestra: sin tono de piel (el tono no cambia el significado). */
export const emojiBase = (emoji: string) => emoji.replace(SKIN_TONES, '').trim()

/** Grafemas (lo que una persona ve como «un emoji»), sin espacios. */
export function graphemes(text: string): string[] {
  const seg = new Intl.Segmenter('es', { granularity: 'grapheme' })
  return [...seg.segment(text)].map((s) => s.segment).filter((g) => g.trim() !== '')
}

/** ¿Es UN solo emoji (no texto, ni números, ni varios)? */
export function isSingleEmoji(value: string): boolean {
  const v = value.trim()
  if (!v || v.length > 32) return false
  return graphemes(v).length === 1 && EMOJI_CHARS.test(v) && HAS_PICTOGRAPH.test(v)
}

/** ¿El texto es SOLO emojis (uno o varios, con espacios)? Ningún número ni letra. */
export function isOnlyEmojis(text: string): boolean {
  const parts = graphemes(text)
  return parts.length > 0 && parts.every(isSingleEmoji)
}

const emojiSchema = z
  .string()
  .trim()
  .refine(isSingleEmoji, 'Solo emojis (uno por casilla, sin texto ni números)')
  .transform(emojiBase)

const emojiListSchema = z
  .array(emojiSchema)
  .max(COPILOT_CONFIRM_MAX_EMOJIS, `Máximo ${COPILOT_CONFIRM_MAX_EMOJIS} emojis por lista`)
  // Repetidos (también con otro tono de piel) se guardan una vez.
  .transform((list) =>
    list.filter((e, i) => list.findIndex((x) => emojiKey(x) === emojiKey(e)) === i),
  )

export const copilotConfirmConfigSchema = z
  .strictObject({
    /** Emojis que confirman (SÍ). */
    yes: emojiListSchema,
    /** Emojis que cancelan (NO). */
    no: emojiListSchema,
    /** Valen como REACCIÓN sobre el resumen. */
    asReaction: z.boolean(),
    /** Valen como MENSAJE de respuesta (solo el emoji). */
    asMessage: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const yes = new Set(v.yes.map(emojiKey))
    const both = v.no.filter((e) => yes.has(emojiKey(e)))
    if (both.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['no'],
        message: `${both.join(' ')} no puede confirmar y cancelar a la vez: quítalo de una lista`,
      })
    }
  })
export type CopilotConfirmConfig = z.infer<typeof copilotConfirmConfigSchema>

export const defaultCopilotConfirmConfig = (): CopilotConfirmConfig => ({
  yes: ['👍', '✅', '✔️', '👌'],
  no: ['👎', '❌', '🚫'],
  asReaction: true,
  asMessage: true,
})

export const copilotConfirmStateSchema = z.object({
  config: copilotConfirmConfigSchema,
  /** null = nunca se guardó (valores por defecto). */
  updatedAt: isoDateTimeSchema.nullable(),
})
export type CopilotConfirmState = z.infer<typeof copilotConfirmStateSchema>

/**
 * SÍ / NO de un emoji (reacción) o de un mensaje que es SOLO emojis iguales («👍», «👍👍», «👍🏽 👍»).
 * Cualquier otra cosa (texto, emojis distintos o que no están en la lista) → null.
 */
export function emojiVote(text: string, config: CopilotConfirmConfig): 'yes' | 'no' | null {
  if (!isOnlyEmojis(text)) return null
  const keys = new Set(graphemes(text).map(emojiKey))
  if (keys.size !== 1) return null
  const [key] = keys
  if (config.yes.some((e) => emojiKey(e) === key)) return 'yes'
  if (config.no.some((e) => emojiKey(e) === key)) return 'no'
  return null
}

/**
 * La línea del resumen que explica cómo confirmar con emojis (breve, según el chat y las vías
 * encendidas). Vacía si no hay vía encendida o las listas están vacías.
 */
export function confirmEmojiHint(config: CopilotConfirmConfig, group: boolean): string {
  const yes = config.yes[0]
  const no = config.no[0]
  if (!yes && !no) return ''
  const pair = yes && no ? `${yes} o ${no}` : (yes ?? no ?? '')
  if (config.asReaction && config.asMessage) {
    return group
      ? `También vale reaccionar con ${pair}, o responder citándolo solo con el emoji.`
      : `También vale reaccionar o responder con ${pair}.`
  }
  if (config.asReaction) return `También vale reaccionar con ${pair} a este mensaje.`
  if (config.asMessage) {
    return group
      ? `También vale responder con ${pair} citándolo.`
      : `También vale responder con ${pair}.`
  }
  return ''
}
