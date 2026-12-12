import {
  ABUSE_DEFAULTS,
  type AssistantNodes,
  type AssistantPauseReason,
} from '@inmobiliaria/contracts'

/*
 * Umbrales del antiabuso del asistente. Criterio: un cliente real NO los alcanza. El
 * buffer de 5 s ya junta las ráfagas humanas en un solo turno, así que los topes miran señales
 * que un humano no produce (decenas de mensajes en minutos, el mismo texto una y otra vez,
 * respuestas largas en 2 s, menús de otro bot) y el costo (turnos de IA).
 *
 * Lo EDITABLE (ráfaga, repetidos, enfriamiento y topes de respuestas de IA por conversación y por
 * inmobiliaria) vive en el nodo «Reglas y límites» del asistente configurable (se guarda en la
 * base, aplica en el siguiente mensaje al publicar): `abuseSettingsOf(config.nodes.rules)`.
 * `ABUSE_DEFAULTS` (contracts) son solo los valores por defecto. Lo de abajo (`ABUSE_SIGNALS`)
 * son parámetros internos de las heurísticas de "otro bot" y "sin sentido", no de negocio.
 */

/** Umbrales editables por la inmobiliaria (de la versión publicada del asistente). */
export interface AbuseSettings {
  /** Detectores encendidos (los topes de costo aplican siempre). */
  enabled: boolean
  flood: { short: { count: number; minutes: number }; long: { count: number; minutes: number } }
  repeated: { count: number; minutes: number; shortCount: number; shortMaxChars: number }
  cooldownMinutes: number
  /** intentos de manipulación (30 min) que pausan al asistente en el chat. */
  manipulationAttempts: number
  budget: { conversationHour: number; conversationDay: number; tenantDay: number }
}

type AbuseFields = Pick<AssistantNodes['rules'], keyof typeof ABUSE_DEFAULTS>

/** Umbrales a partir del nodo Reglas (campos ausentes → valores por defecto). */
export function abuseSettingsOf(rules: Partial<AbuseFields> = {}): AbuseSettings {
  const v = { ...ABUSE_DEFAULTS, ...rules }
  return {
    enabled: v.abuse_protection,
    flood: {
      // Ráfaga corta editable (2 min) y una sostenida proporcional (15 min: ×8/3 → 15 → 40).
      short: { count: v.abuse_flood_messages, minutes: 2 },
      long: { count: Math.round((v.abuse_flood_messages * 8) / 3), minutes: 15 },
    },
    repeated: {
      count: v.abuse_repeated_messages,
      minutes: 15,
      // "si", "ok", "👍": respuestas cortas legítimas → hacen falta 3 más.
      shortCount: v.abuse_repeated_messages + 3,
      shortMaxChars: 3,
    },
    cooldownMinutes: v.abuse_cooldown_minutes,
    manipulationAttempts: v.abuse_manipulation_attempts,
    budget: {
      conversationHour: v.ai_turns_per_hour,
      conversationDay: v.ai_turns_per_day,
      tenantDay: v.ai_turns_tenant_day,
    },
  }
}

export const DEFAULT_ABUSE_SETTINGS = abuseSettingsOf()

/** Parámetros internos de las heurísticas (no de negocio; ajustarlos exige revisar las pruebas). */
export const ABUSE_SIGNALS = {
  /** Ventana máxima que miran los detectores (mensajes más viejos no cuentan). */
  windowMinutes: 30,
  /** Mensajes leídos como máximo por chequeo (índice por conversación). */
  maxMessages: 160,
  gibberish: {
    /** 4 de los últimos 6 mensajes de texto (15 min) sin sentido. */
    count: 4,
    of: 6,
    minutes: 15,
  },
  bot: {
    /** 2 mensajes con firma de autorespondedor o menú numerado, con respuesta nuestra entre ellos. */
    autoReplies: 2,
    /**
     * El mismo texto ≥ 15 caracteres 4 veces, cada una tras una respuesta NUESTRA distinta (un
     * humano que insiste "quiero hablar con un asesor" suele variar, y 3 todavía puede ser él).
     */
    sameAnswer: { count: 4, minChars: 15 },
    /** 3 respuestas de ≥ 40 caracteres que llegan ≤ 2 s después de la nuestra (nadie escribe así). */
    instant: { count: 3, minChars: 40, seconds: 2 },
    /**
     * Bucle bot↔bot: 12 idas y vueltas en 15 min con mediana ≤ 8 s solo ABRE la sospecha;
     * pausa si además hay una señal de máquina (`loop.ts`). Una persona que contesta rápido con
     * preguntas distintas no cumple ninguna (ráfagas reales de 5–14 s).
     */
    loop: {
      exchanges: 12,
      minutes: 15,
      medianSeconds: 8,
      /** Parte de sus mensajes que debe mostrar la señal (autorespuesta, repetición, escritura). */
      share: 0.5,
      /** Palabras en común (Jaccard) para «casi idénticos» (textos de ≥ 3 palabras). */
      similarity: 0.8,
      /** Escritura imposible: ≥ 25 caracteres a ≥ 12 caracteres/s (una persona: 3–7/s). */
      typingMinChars: 25,
      charsPerSecond: 12,
      /** Metrónomo: intervalos (≤ 5 %) y largos (≤ 10 %) casi constantes, textos de ≥ 20. */
      metronomeMinChars: 20,
      metronomeGapVariation: 0.05,
      metronomeLengthVariation: 0.1,
      /** Ritmo extremo: ≥ 20 idas y vueltas con mediana ≤ 2 s. */
      extremeExchanges: 20,
      extremeMedianSeconds: 2,
    },
    /**
     * la PRIMERA pausa por «otro bot» se reanuda sola (si era una persona, no se queda sin
     * respuesta) tras el enfriamiento del nodo Reglas, con este tope; la segunda en 24 h espera a
     * una persona. Un bot de verdad vuelve a caer enseguida.
     */
    cooldownMaxMinutes: 10,
  },
} as const

/** Motivos que se reanudan solos tras el enfriamiento (los demás esperan a una persona). */
export const COOLDOWN_REASONS: ReadonlySet<AssistantPauseReason> = new Set([
  'flood',
  'repeated',
  'gibberish',
  'budget',
  // la primera vez (con tope `ABUSE_SIGNALS.bot.cooldownMaxMinutes`); la segunda, una persona.
  'bot_detected',
  // la primera vez se reanuda sola; si reincide en 24 h, la revisa una persona (escala).
  'manipulation',
])

/** Una segunda pausa automática en 24 h ya no se reanuda sola: la revisa una persona. */
export const STRIKE_WINDOW_HOURS = 24

/** Motivos que crean una escalación (que una persona lo vea): todos salvo la ráfaga suelta. */
export const ESCALATE_REASONS: ReadonlySet<AssistantPauseReason> = new Set([
  'repeated',
  'gibberish',
  'bot_detected',
  'budget',
  'agent_pause',
])

/** Motivo de la escalación que abre el antiabuso (dedup: una abierta por lead). */
export const ABUSE_ESCALATION_REASON = 'assistant_paused'
