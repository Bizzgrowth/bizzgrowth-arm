/** 75 → "1:15"; 3725 → "1:02:05"; NaN/negativo → "0:00". */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** "1 minuto 15 segundos" (lectores de pantalla). */
export function spokenTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0 segundos'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const part = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [
    h ? part(h, 'hora', 'horas') : null,
    m ? part(m, 'minuto', 'minutos') : null,
    s || (!h && !m) ? part(s, 'segundo', 'segundos') : null,
  ]
    .filter(Boolean)
    .join(' ')
}

/** Final del tramo descargado que contiene `time` (barra de buffer). */
export function bufferedEnd(ranges: TimeRanges | null | undefined, time: number): number {
  if (!ranges) return 0
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= time + 0.5 && time <= ranges.end(i)) return ranges.end(i)
  }
  return 0
}

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

export const rateLabel = (r: number) => (r === 1 ? 'Normal' : `${String(r).replace('.', ',')}×`)
