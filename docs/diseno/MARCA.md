# Marca Bizzgrowth ARM: guía de identidad

Logo propio y neutro, pensado para que cualquiera pueda usarlo, cambiarlo o sustituirlo por el de su
inmobiliaria. Código: `apps/web/src/components/brand/` (fuente única `geometry.ts` + trazos
`arm-trazos.ts`). Archivos: `apps/web/public/brand/` y la raíz de `public/` (favicons, manifest).

## 1. El logo

Un **edificio** geométrico (torre azul con remate inclinado y ventanas, ala baja verde, volumen
trasero gris y una base) a la izquierda del texto **ARM** en azul. Debajo de «ARM», **BIZZGROWTH**
en mayúsculas espaciadas, en pizarra, con el mismo ancho que «ARM» y apoyado en la base del edificio.
Textos en Inter (SIL OFL 1.1) convertidos a trazos: no hace falta cargar ninguna fuente.

## 2. Paleta (sRGB) y contraste WCAG

| Nombre | HEX | Uso | Contraste |
| --- | --- | --- | --- |
| Azul | `#1C3259` | «ARM», torre, botones de marca | 12,7:1 sobre blanco (AAA) |
| Verde | `#4A866E` | Ala baja, filetes, acentos gráficos | 4,3:1 sobre blanco: solo gráfico, no texto pequeño |
| Gris | `#86868F` | Volumen trasero | 3,6:1 sobre blanco: solo gráfico |
| Pizarra | `#3F3F5A` | «BIZZGROWTH» | 10,1:1 sobre blanco |
| Verde claro | `#7DC2A5` | Versión oscura: ala baja; acentos sobre oscuro | 8,8:1 sobre Noche |
| Gris claro | `#A3A3AD` | Versión oscura: volumen trasero | 7,3:1 sobre Noche |
| Pizarra clara | `#D3D4E0` | Versión oscura: «BIZZGROWTH» | 12,4:1 sobre Noche |
| Noche | `#0A152A` | Fondos oscuros, velos sobre foto, Open Graph | 18,2:1 con blanco |

La interfaz toma sus tokens de `apps/web/src/styles/` (`--primary` es un azul algo más luminoso que
el del logo para que los controles se distingan del texto; `--gold` es el acento verde: el nombre
del token se mantiene por compatibilidad).

## 3. Versiones

| Versión | Componente | Archivos (`public/brand/svg/`) |
| --- | --- | --- |
| Logo completo (principal) | `<BrandLogo layout="horizontal" />` (= `vertical`) | `arm-logo-{color,oscuro,blanco,negro}.svg` |
| Una línea (cabeceras bajas) | `<BrandLogo layout="line" />` · `<BrandWordmark line />` | `arm-logo-linea-*.svg` |
| Monograma (edificio + «ARM») | `<BrandWordmark />` | `arm-monograma-*.svg` |
| Isotipo (el edificio) | `<BrandIsotipo variant="plain\|white\|mono" />` | `arm-isotipo-*.svg` |
| Isotipo simplificado (16–40 px) | `<BrandIsotipo detail="simple" />` (automático < 40 px) | `arm-isotipo-simple-*.svg` |
| Ícono de app | `<BrandIsotipo variant="color" />` (baldosa azul) | `arm-icono-app.svg`, `favicon.svg`, PNG |

Variantes de color: `color` (se adapta al modo oscuro), `dark` (versión oscura siempre), `white`
(negativo sobre foto; el volumen gris queda al 55 % de opacidad) y `mono` (`currentColor`, gris al
50 %). `<BrandLogo layout="auto" />` usa el logo completo desde 56 px de alto y la versión en una
línea por debajo.

El **isotipo simplificado** es el mismo edificio redibujado en una rejilla de 48 con módulos de 3
(1 px exacto a 16 px) y sin ventanas, que a ese tamaño se empastarían.

## 4. Zona de protección y tamaños mínimos

- Zona de protección: 2 × la altura de las mayúsculas de «BIZZGROWTH» libre alrededor.
- Mínimos en pantalla: logo completo 56 px de alto; una línea 20 px (recomendado 28 px); isotipo
  completo 40 px; isotipo simplificado 16 px.

## 5. Usos correctos e incorrectos

Correcto: usar los componentes o los archivos generados; versión en color sobre fondos claros;
versión oscura sobre Noche o fotografía con velo; negativo sobre fotografía.

Incorrecto: redibujar el logo o escribirlo con otra fuente; deformarlo o rotarlo; cambiar las tintas;
poner el volumen gris al 100 % en las versiones de una tinta (se funde con la torre); añadir sombras
o degradados; usarlo en color sobre fotos sin velo.

## 6. Regenerar los archivos

```bash
# Favicons, PNG, manifest, SVG de cada versión, imagen Open Graph y fotos del banner
node apps/web/scripts/brand/brand-assets.ts   # idempotente; las fotos del banner solo si faltan

# Textos convertidos a trazos (arm-trazos.ts y og-text.ts); fuentes: Inter y Newsreader (OFL)
uv run --no-project --with fonttools --with uharfbuzz --with brotli python \
  docs/diseno/herramientas/contornear-texto.py docs/diseno/herramientas/textos-marca.json salida.json
```

`textos-marca.json` apunta a `fuentes/inter.ttf` y `fuentes/newsreader.ttf` (variables; también
sirven los `.woff2` de `@fontsource-variable`). Para usar tu propia marca: cambia los trazos en
`arm-trazos.ts` (mismas claves exportadas) y `BRAND_NAME` en `geometry.ts`, y regenera.

## 7. Tipografía

- **Logo**: Inter (SIL OFL 1.1) convertida a trazos (`arm-trazos.ts`); no se carga ninguna fuente.
- **Panel**: Inter (texto) y Plus Jakarta Sans (títulos, `font-display`), autoalojadas con
  `@fontsource-variable`.
- **Páginas públicas**: Newsreader (serif editorial, titulares y precios) + Inter; Plus Jakarta Sans no se
  descarga en lo público (`<html data-public>`, ver [FRONTEND](../arquitectura/FRONTEND.md)).
- Todas con licencia SIL OFL 1.1: se pueden redistribuir con su licencia.
