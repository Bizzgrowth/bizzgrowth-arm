import type { AiPrice, AiProvider } from '@inmobiliaria/contracts'

/* Formatos de la sección IA: dólares con los decimales justos y tokens compactos. */

const usd2 = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const usd4 = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
})
const compact = new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 })
const full = new Intl.NumberFormat('es-CO')
const plain = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 6 })

/** USD: centavos si ≥ 1; hasta 4 decimales si es menos (un turno cuesta milésimas). */
export function formatUsd(n: number): string {
  if (n === 0) return usd2.format(0)
  if (Math.abs(n) < 0.0001) return '< US$0,0001'
  return Math.abs(n) >= 1 ? usd2.format(n) : usd4.format(n)
}

const cop = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})

/** Equivalente en pesos con la tasa fijada por el administrador (sin tasa: nada). */
export const formatCop = (usd: number, rate: number | null | undefined) =>
  rate ? `≈ ${cop.format(usd * rate)}` : null

/**
 * Gasto de un período: nunca «0,00» cuando faltan precios. Tokens sin precio y costo 0 =
 * «sin precio registrado»; costo parcial = el costo conocido y el aviso.
 */
export function spendText(
  t: { costUsd: number; unpricedTokens: number; tokensIn: number; tokensOut: number },
  rate: number | null | undefined,
): { main: string; note: string | null } {
  if (t.tokensIn + t.tokensOut === 0) return { main: formatUsd(0), note: 'sin consumo' }
  if (t.unpricedTokens > 0 && t.costUsd === 0) return { main: 'sin precio registrado', note: null }
  const pesos = formatCop(t.costUsd, rate)
  return {
    main: formatUsd(t.costUsd),
    note: [pesos, t.unpricedTokens > 0 ? 'faltan precios de algunos modelos' : null]
      .filter(Boolean)
      .join(' · '),
  }
}

export const formatTokens = (n: number) => (n < 10_000 ? full.format(n) : compact.format(n))
export const formatCount = (n: number) => full.format(n)
/** Precio por millón tal cual (sin redondear: 0,006). */
export const formatPrice = (n: number | null) => (n === null ? '—' : `US$${plain.format(n)}`)

export function priceSummary(p: AiPrice | null): string | null {
  if (!p || p.inputPerMTok === null || p.outputPerMTok === null) return null
  return `${formatPrice(p.inputPerMTok)} entrada · ${formatPrice(p.outputPerMTok)} salida por millón`
}

/** Color fijo por proveedor (paleta de datos validada del dashboard). */
export const PROVIDER_DOT: Record<AiProvider, string> = {
  deepseek: 'bg-[#2a78d6]',
  openai: 'bg-[#1baf7a]',
  anthropic: 'bg-[#eb6834]',
  gemini: 'bg-[#6250d6]',
}
