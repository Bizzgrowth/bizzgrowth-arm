# styles

Estilos globales y tokens de Tailwind 4 (`@theme`). Desde 7.9, un CSS por entrada:

| Archivo | Qué es |
|---|---|
| `theme.css` | Tema común: tokens claro/oscuro, `@theme`, variante `dark`, `@layer base`, utilidades y animaciones. Sin `@import "tailwindcss"` ni fuentes. |
| `index.css` | CSS del **panel** (`src/main.tsx`): Tailwind escanea `src/` (`source("../")`, sin `mocks/`, `sw/` ni `.md`) y carga Inter, Plus Jakarta Sans y Newsreader. Lo propio de un solo módulo diferido (degradados, velos, medidas) va en el CSS de ese módulo, no como utilidad arbitraria. |
| `public.css` | CSS de las **páginas públicas** (`src/public-app/main.tsx`): `@import "tailwindcss" source(none)` + `@source` de lo que pintan (portal, catálogo, ficha, guardados, legales…) y `@source not` de lo del panel que vive en carpetas compartidas. Solo Inter y Newsreader. |

Si una página pública empieza a importar un módulo de otra carpeta, añade su `@source` en
`public.css`: `tests/styles/public-css-sources.test.ts` recorre el grafo de imports de la entrada
pública y falla si algún archivo alcanzable no está cubierto (o está excluido).
