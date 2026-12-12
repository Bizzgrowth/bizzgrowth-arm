/*
 * Archivos generados para el mock de la Bandeja rica (`inbox-rich.ts`): onda y tono del audio y
 * un PDF mínimo (sin archivos con derechos). Datos ficticios.
 */

export const WAVE = [
  12, 30, 55, 80, 62, 40, 72, 95, 60, 35, 22, 48, 70, 88, 64, 30, 18, 42, 66, 90, 74, 50, 28, 14,
  36, 58, 82, 70, 46, 24, 16, 40, 62, 84, 66, 38, 20, 12,
]

/** WAV de 6 s (tono suave) para el reproductor. */
export function tone(seconds = 6, rate = 8000): ArrayBuffer {
  const n = seconds * rate
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  w(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  w(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  w(36, 'data')
  v.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) {
    const env = Math.sin((Math.PI * (i % rate)) / rate)
    v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 330 * i) / rate) * 6000 * env), true)
  }
  return buf
}

export const PDF = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`
