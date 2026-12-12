/*
 * DETECCIÓN DETERMINISTA de una revocatoria o una solicitud de supresión en un mensaje del
 * cliente (Ley 1581 art. 8 lit. e). No depende del modelo de IA: corre ANTES de la IA en el
 * pipeline de mensajes entrantes. Normaliza el texto (minúsculas, sin tildes ni signos) y busca
 * frases inequívocas. Para evitar falsos positivos:
 *  - "no autorizo" / "no acepto" solo cuentan solos o con un objeto de DATOS ("no autorizo el
 *    tratamiento", "no autorizo que usen mis datos"); "no autorizo la visita del martes" no;
 *  - "no me escriban" y similares solo si después no sigue nada o sigue un cierre ("más",
 *    "nunca más", "por favor"…); "no me escriban por la mañana" o "más tarde" no;
 *  - una condición ("¿qué pasa si no autorizo?") no es una revocatoria.
 * Ante la duda NO se marca: el asistente sigue y, si el cliente insiste, escala a un asesor.
 */

export type DataRightsIntent = 'revocation' | 'suppression'

/** Minúsculas, sin tildes ni signos, espacios simples ("¡Bórrenme!" → "borrenme"). */
export function normalizeForIntent(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .replace(/\bq\b/g, 'que')
    .replace(/\s+/g, ' ')
    .trim()
}

const CLOSING =
  /^(?:(?:mas|nunca|nunca mas|jamas|por favor|porfa|gracias|ya|de nuevo|otra vez|en adelante|por este medio|por aqui|por ningun medio|por whatsapp|por instagram|por messenger|a este numero)\b.*)?$/

/** Lo que sigue a la frase es un cierre (o nada), no una matización temporal. */
function closingTail(tail: string): boolean {
  const t = tail.trim()
  if (/^mas (tarde|tardecito|luego|adelante)\b/.test(t)) return false
  return CLOSING.test(t)
}

interface Rule {
  re: RegExp
  intent: DataRightsIntent
  /** Exige que después de la frase solo venga un cierre. */
  tail?: boolean
}

const DATA_OBJECT =
  '(?:(?:el|al) tratamiento|(?:el )?uso de mis datos|(?:el )?manejo de mis datos|mis datos|mi informacion|que (?:usen|traten|guarden|almacenen|compartan|utilicen|manejen|tengan) mis datos|que me (?:escriban|contacten))'

const RULES: Rule[] = [
  // --- Supresión -----------------------------------------------------------------------------
  {
    re: /\b(?:borr|elimin|supri)\w* (?:todos )?(?:mis|todos mis|los|mi) (?:datos|informacion|registros?)\b/,
    intent: 'suppression',
  },
  {
    re: /\b(?:borr|elimin|supri)\w* (?:mi )?(?:numero|telefono|contacto) de (?:su|sus|la|las|esta|el) (?:base|bases|lista|sistema|registro)/,
    intent: 'suppression',
  },
  {
    re: /\b(?:eliminenme|borrenme|saquenme|quitenme|sacarme|eliminarme|borrarme|quitarme) de (?:su|sus|la|las|esta|el|todas? las?) ?(?:base|bases|lista|listas|sistema|registro|datos)/,
    intent: 'suppression',
  },
  { re: /^(?:eliminenme|borrenme|eliminarme|borrarme)\b/, intent: 'suppression', tail: true },
  {
    re: /\bno (?:quiero|deseo) (?:estar|aparecer|seguir) en (?:su|sus|la|esta) (?:base|lista|sistema)/,
    intent: 'suppression',
  },
  // --- Revocatoria ---------------------------------------------------------------------------
  { re: /^(?:yo )?no (?:lo |la )?autorizo\b/, intent: 'revocation', tail: true },
  { re: new RegExp(`\\bno (?:lo )?autorizo ${DATA_OBJECT}`), intent: 'revocation' },
  {
    re: /\bno (?:doy|otorgo|di) (?:mi |la |el )?(?:autorizacion|consentimiento)\b/,
    intent: 'revocation',
  },
  {
    re: /\b(?:revoco|retiro|cancelo|quiero revocar|quiero retirar|deseo revocar) (?:la |mi |el )?(?:autorizacion|consentimiento)\b/,
    intent: 'revocation',
  },
  {
    re: new RegExp(
      `\\bno acepto (?:el aviso|la politica|los terminos|el tratamiento|${DATA_OBJECT})`,
    ),
    intent: 'revocation',
  },
  {
    re: /\bno (?:quiero|deseo) que me (?:sigan |vuelvan a )?(?:escriban|escribiendo|escribir|contacten|contactando|contactar|molesten|manden mensajes|envien mensajes)\b/,
    intent: 'revocation',
    tail: true,
  },
  {
    re: /\bno me (?:escriban|contacten|molesten|sigan escribiendo|sigan contactando|vuelvan a escribir|vuelvan a contactar)\b/,
    intent: 'revocation',
    tail: true,
  },
  {
    re: /\bno me (?:manden|envien|sigan mandando|sigan enviando) (?:mas )?(?:mensajes|informacion|publicidad|nada)\b/,
    intent: 'revocation',
  },
  {
    re: /\bdejen de (?:escribirme|contactarme|molestarme|enviarme mensajes|mandarme mensajes|enviarme informacion|mandarme informacion)\b/,
    intent: 'revocation',
  },
  {
    re: /\bno (?:quiero|deseo) recibir (?:mas )?(?:mensajes|informacion|publicidad|notificaciones)\b/,
    intent: 'revocation',
  },
  {
    re: /\b(?:quiero darme|deseo darme|darme|denme|me doy) de baja\b/,
    intent: 'revocation',
  },
  { re: /^(?:stop|baja|unsubscribe)$/, intent: 'revocation' },
]

/**
 * ¿La coincidencia está dentro de una condición? ("qué pasa si no autorizo", "y si no…"). Un
 * "sí" con tilde, o un "si" al inicio seguido de algo que no es una negación, es afirmativo.
 */
function conditional(s: string, index: number, original: string): boolean {
  const words = s.slice(0, index).trim().split(' ')
  const before = words.slice(-2)
  if (!before.includes('si')) return false
  if (/(^|[^\p{L}])sí([^\p{L}]|$)/u.test(original.normalize('NFC').toLowerCase())) return false
  const startsWithSi = words.length <= 2 && words[0] === 'si'
  return !(startsWithSi && !s.slice(index).startsWith('no '))
}

/** Revocatoria, supresión o nada. La supresión gana si el mensaje pide las dos cosas. */
export function detectDataRightsIntent(text: string): DataRightsIntent | null {
  const s = normalizeForIntent(text)
  if (!s || s.length > 2000) return null
  let found: DataRightsIntent | null = null
  for (const rule of RULES) {
    const m = rule.re.exec(s)
    if (!m) continue
    if (conditional(s, m.index, text)) continue
    if (rule.tail && !closingTail(s.slice(m.index + m[0].length))) continue
    if (rule.intent === 'suppression') return 'suppression'
    found = 'revocation'
  }
  return found
}
