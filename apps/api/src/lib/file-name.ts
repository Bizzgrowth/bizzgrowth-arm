/*
 * Nombre de archivo que manda el cliente. Solo se guarda para MOSTRARLO ("IMG_2025.HEIC");
 * nunca decide la clave en el almacenamiento (siempre `<tenant>/…/<uuid>.<ext del tipo real>`)
 * ni el tipo del archivo. Aun así se limpia:
 *  - rutas (`../../etc/passwd`, `C:\fakepath\foto.jpg`) → solo el último segmento;
 *  - caracteres de control, NUL y saltos de línea (inyección en registros/cabeceras);
 *  - caracteres invisibles de dirección (U+202E "exe.jpg" que se lee al revés, U+2066–U+2069,
 *    U+200B–U+200F, U+FEFF);
 *  - espacios de sobra; máximo 255 caracteres. Vacío o solo puntos → null.
 */

// biome-ignore lint/suspicious/noControlCharactersInRegex: se eliminan a propósito.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

export function safeFileName(raw: string | null | undefined, max = 255): string | null {
  if (!raw) return null
  const last = raw.split(/[\\/]/).pop() ?? ''
  const clean = last.replace(CONTROL, '').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()
  if (!clean || /^\.+$/.test(clean)) return null
  return clean.slice(0, max)
}
