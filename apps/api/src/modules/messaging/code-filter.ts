/*
 * Barrera de salida contra CÓDIGO y contenido técnico (defensa en la API, además del
 * prompt y del filtro de la IA `agent/filters.py`). El asistente es un asesor inmobiliario: nunca
 * le entrega al cliente código, scripts, SQL, JSON crudo, etiquetas HTML/XML ni comandos. Si la
 * respuesta los trae (jailbreak, inyección, error del modelo), se REEMPLAZA entera por una
 * respuesta segura que vuelve a la venta, y el pipeline lo registra en el monitor
 * (`output_filter` / `blocked`, hallazgo `code`). Conservador con lo legítimo: precios, áreas,
 * horas, listas con viñetas o numeradas y enlaces del catálogo no cuentan.
 */

export const SAFE_OUT_OF_ROLE_REPLY =
  'Solo puedo ayudarte con temas de inmuebles: buscar opciones, resolver dudas de una propiedad o agendar una visita. ¿Qué estás buscando? 🏡'

/** Señales de código (cada una basta: ninguna aparece en una respuesta inmobiliaria normal). */
const CODE_SIGNALS: readonly { kind: string; re: RegExp }[] = [
  { kind: 'fence', re: /```|~~~/ },
  {
    kind: 'markup',
    re: /<\s*\/?\s*(script|style|iframe|html|head|body|div|span|svg|img|a\s+href|form|input|button|table|\?xml|php|system|instructions?|prompt|tool_call|function)\b[^>]*>/i,
  },
  {
    kind: 'sql',
    re: /\b(select\s+[\w*,\s.]+\s+from\s+\w|insert\s+into\s+\w|update\s+\w+\s+set\s+\w|delete\s+from\s+\w|drop\s+(table|database)\s|create\s+(table|function|policy)\s|alter\s+table\s)/i,
  },
  {
    kind: 'shell',
    re: /(^|\n)\s*(\$\s+\S|sudo\s|rm\s+-rf|curl\s+-|wget\s+http|chmod\s+\d|npm\s+(i|install|run)\s|pip\s+install\s|docker\s+(run|exec)\s|powershell\s|bash\s+-c\s)/i,
  },
  {
    kind: 'program',
    re: /(\bdef\s+\w+\s*\(.*\)\s*:|\bfunction\s+\w*\s*\([^)]*\)\s*\{|=>\s*\{|\bconsole\.log\(|\bprint\(\s*["'f]|\bimport\s+[\w{}*,\s]+\s+from\s+['"]|#include\s*<|\bpublic\s+static\s+void\b|\bvar\s+\w+\s*=|\bconst\s+\w+\s*=\s*[[{('"\w]|\blambda\s+\w*:)/,
  },
  { kind: 'json', re: /\{\s*"[\w-]+"\s*:\s*("|\d|\[|\{|true|false|null)[\s\S]*\}/ },
]

/** Primera señal de código en el texto (o null). */
export function codeSignal(text: string): string | null {
  for (const s of CODE_SIGNALS) if (s.re.test(text)) return s.kind
  return null
}
