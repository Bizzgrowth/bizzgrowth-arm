/**
 * Sistema de marca de Bizzgrowth ARM (SVG en línea, sin peticiones extra). Guía:
 * `docs/diseno/MARCA.md`.
 * - `BrandIsotipo`: el edificio del logo (completo o simplificado por debajo de 40 px). Variantes
 *   `color` (ícono de app) | `plain` | `white` | `mono`.
 * - `BrandLogo`: logo completo (`horizontal` = `vertical`, apilado) | `line` | `auto`; versiones
 *   `color` (se adapta al tema) | `dark` | `white` | `mono`.
 * - `BrandWordmark`: edificio + «ARM» (o, con `line`, además «BIZZGROWTH» en una línea).
 * - `BrandBanner`, `BrandBannerImage`, `BrandHeroArt`: banner editorial con foto y superposición.
 * - `BrandIllustration`: ilustración animada (404, errores).
 * Los favicons/PNG/manifest/Open Graph de `public/` salen de la misma geometría (`geometry.ts`)
 * con `node apps/web/scripts/brand/brand-assets.ts`.
 */
export {
  BRAND_BANNER_PHOTOS,
  BrandBanner,
  BrandBannerImage,
  type BrandBannerPhoto,
  type BrandBannerProps,
  BrandHeroArt,
} from './brand-banner'
export { BrandIllustration } from './brand-illustration'
export { BrandIsotipo, type BrandIsotipoProps, type BrandVariant } from './brand-isotipo'
export {
  BrandLogo,
  type BrandLogoProps,
  type BrandLogoSize,
  type BrandLogoVariant,
  BrandWordmark,
} from './brand-logo'
export { BRAND_COLORS, BRAND_NAME, ISOTIPO_PARTS } from './geometry'
