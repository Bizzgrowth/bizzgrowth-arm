import type { BrandInk } from './geometry'

/**
 * Clases de relleno por tinta para cada versión de color (Tailwind ve los valores literales).
 * - `color`: colores del logo original; en modo oscuro, la versión oscura.
 * - `dark`: versión oscura SIEMPRE (fondos Noche/azul de marca o fotos con velo).
 * - `white`: negativo; el volumen gris queda en blanco translúcido para no fundirse con la torre.
 * - `mono`: una tinta (`currentColor`), con el volumen gris a media opacidad por el mismo motivo.
 */
export const INK_CLASSES: Record<'color' | 'dark' | 'white' | 'mono', Record<BrandInk, string>> = {
  color: {
    navy: 'fill-[#1c3259] dark:fill-white',
    green: 'fill-[#4a866e] dark:fill-[#7dc2a5]',
    gray: 'fill-[#86868f] dark:fill-[#a3a3ad]',
    descriptor: 'fill-[#3f3f5a] dark:fill-[#d3d4e0]',
  },
  dark: {
    navy: 'fill-white',
    green: 'fill-[#7dc2a5]',
    gray: 'fill-[#a3a3ad]',
    descriptor: 'fill-[#d3d4e0]',
  },
  white: {
    navy: 'fill-white',
    green: 'fill-white',
    gray: 'fill-white/55',
    descriptor: 'fill-white',
  },
  mono: {
    navy: 'fill-current',
    green: 'fill-current',
    gray: 'fill-current opacity-50',
    descriptor: 'fill-current',
  },
}
