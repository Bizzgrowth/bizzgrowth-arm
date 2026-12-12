# Frontend (apps/web)

> **En corto:** SPA React 19 + Vite con TanStack Router/Query, Tailwind 4 y Radix: estructura, sistema de diseño, permisos en la UI, portal público y mapas.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md) · [seguridad](../diagramas/seguridad.md)

SPA en español con **React 19 + Vite 8 + TanStack Router (rutas por archivo) + TanStack Query**, Tailwind 4,
componentes Radix (estilo shadcn, copiados en el repo), **motion**, sonner (toasts), vaul (drawer móvil),
react-hook-form + Zod (esquemas de `@inmobiliaria/contracts`), cliente de Better Auth y Lenis (solo páginas
públicas). Sin Next.js.

## Estructura

```
apps/web/
  index.html, public/     /theme-init.js (tema antes del primer pintado), favicon, manifest, brand/, img/ (CREDITOS.md)
  src/
    main.tsx, router.tsx  QueryClient + MotionProvider + RouterProvider; preload por intención
    app-root.tsx          MISMO árbol en build (pre-render) y navegador
    routes/               Rutas por archivo (routeTree.gen.ts lo genera el plugin; se versiona): index (portal),
                          _auth/* (login, reset…; SIN registro público), _app/* (panel con requireSession),
                          _app/plataforma/* (consola; `requirePlatformAdmin`), security-setup, aceptar-terminos,
                          publica-con-nosotros, guardados, p/$slug (catálogo y ficha), legales
    features/             un directorio por módulo (auth, shell, portal, public-catalog, assistant, inbox, leads,
                          properties, appointments, channels, assistant-config, copilot, platform, maps…)
    components/           brand/ (marca), ui/ (sistema de diseño), shared/ (piezas del panel y portal)
    motion/  lib/         animación; api-client, query-keys, stale-times, event-bus, theme, env, labels…
    mocks/ · public-app/ · sw/   MSW (dev con VITE_USE_MOCKS=true) · entrada pública (islas) · Service Worker
    styles/               theme.css (tokens), index.css (panel), public.css (público); ver styles/README.md
  build-plugins/          bundle-budget, css-options, prerender, public-shell, delivery, seo-head…
  tests/                  Vitest (misma estructura que src/); utilidades en tests/support/
```

Alias `@/` → `src/`.

## Sistema de diseño

**Tokens** (`src/styles/theme.css`, OKLCH, claro por defecto + `.dark`): colores semánticos (`background`, `card`,
`primary`, `gold` = acento de marca, `success/warning/destructive/info`, `sidebar*`…), radios, sombras y curvas;
los pares texto/fondo cumplen WCAG AA. **Tipografía** autoalojada: Inter (texto) y Plus Jakarta Sans (títulos del
panel); lo público usa Newsreader + Inter (ver «Entrada pública»).

**Tema**: `useTheme()` (`lib/theme.ts`) guarda `inmo-theme` (`light | dark | system`); `public/theme-init.js` aplica
la clase antes del primer pintado. **Sin elección guardada el tema es SIEMPRE claro**.

**Marca** (`components/brand`; `features/shell/brand.tsx` exporta `BrandMark`: logo del tenant o isotipo). Favicons,
PNG, manifest y Open Graph salen de `geometry.ts` con `node apps/web/scripts/brand/brand-assets.ts` ([MARCA](../diseno/MARCA.md)).

**Etiquetas** (`src/lib/labels.ts`): un `Record<Enum, string>` por enum de `packages/contracts/src/enums.ts`; nunca
mostrar un código crudo. Solo `import type` de contracts (sin Zod en el bundle).

**Componentes** (`src/components/ui`): Button, Input, FormField, Select, Checkbox, Switch, Card, Badge, Avatar, Dialog,
Sheet, Drawer, DropdownMenu, ContextMenu y ActionMenu, Popover, Tooltip, Tabs, Table, Skeleton, Toaster, EmptyState,
PageHeader, StatCard, DataToolbar, DateField/Calendar y TimeField (NUNCA `<input type="date|time">`), Lightbox y
VideoPlayer (diferido, HLS con `hls.js/light`; [MULTIMEDIA](MULTIMEDIA.md) §7; nunca `<video controls>` nativo).
`ContactAvatar` (`components/shared/contact-avatar/`) lo comparten Bandeja y Leads.

**Imágenes por tamaño** (`lib/responsive-image.ts`): toda foto de propiedad con `srcset` + `sizes` (`IMAGE_SIZES`)
desde `media[].variants`, `width/height` (CLS 0), `loading="lazy"` y `fetchpriority="high"` solo en la LCP
(`CoverImage`). **Fotos que pasan solas** (`CardPhotoCycler` en `PortalCard` y `PropertyCard`): va ENCIMA de la
portada y usa `galleryThumbs` (`PHOTO_CYCLE_TIMING`); en táctil se reproduce UNA tarjeta; sin autoplay con ahorro de
datos ni `prefers-reduced-motion`. Subida de multimedia: `features/properties/components/media-manager/`.

Nada con estilo nativo del navegador (`styles/index.css`: scrollbars, `color-scheme`, autocompletado y foco propios).

## Layout autenticado y scroll

El documento NO hace scroll en la app: `[data-app-shell]` mide `h-dvh` y el contenido se desplaza en `#app-scroll`
(topbar `sticky` dentro), así el bloqueo de scroll de los overlays Radix no mueve la página. En páginas públicas
el body sí hace scroll (`scrollbar-gutter: stable`). Los menús desplegables son NO modales por defecto.

**Sidebar**: 16rem ↔ 4rem con una curva (`--ease-sidebar`); estado en `localStorage` (`inmo-sidebar-collapsed`).

**Organización del panel.** *Lo que afecta a todo el equipo va en Configuración; lo que es solo tuyo, en Mi cuenta*.

Configuración `/settings` (general, team, notifications, inbox, privacy, billing; `SETTINGS_ACCESS`), Conectores
`/conectores` (channels, integrations, api; `CONNECTORS_ACCESS`: admin; asesor solo Canales), Empleado IA
`/empleado-ia` (flow, test, versions, usage, knowledge, automations; `ASSISTANT_ACCESS`: asesor solo Conocimiento),
Citas (`/appointments`, `/availability`, `/agenda`; agenda con `settings:read`) y Mi cuenta `/mi-cuenta` (profile,
security, preferences; todos los roles). Las secciones van en `?tab=`.

Las páginas con secciones usan `components/shared/sectioned-page.tsx` (navegación vertical en escritorio, selector
en tablet/móvil; `visibleGroups` filtra por permiso). Una sección sin permiso cae en la primera visible; un módulo
sin ninguna visible da la 404 de raíz (`requireAnyPermission`). El menú usa `NavItem.anyOf` y la paleta lista cada
sección como «Módulo › Sección» (`shell/palette-sections.ts`). **Overlays**: cierran con Escape y clic fuera;
`Dialog`/`Sheet`/`ResponsiveDialog` aceptan `dirty` (`true`/`false`/`'auto'`) y piden «¿Descartar los cambios?».

## Asistente IA flotante (`features/assistant`)

El chat de datos (`POST /v1/dashboard/chat`, `GET|DELETE …/history`, permiso `dashboard:chat`) vive en una burbuja
abajo a la derecha de `AppLayout`; no aparece en lo público, auth, `/security-setup` ni `/plataforma`. Piezas:
`store.ts`, `assistant-launcher.tsx`, `assistant-window.tsx` (chunk diferido: se descarga al pasar el ratón por la
burbuja), `use-data-chat.ts`. Escritorio: tarjeta no modal; móvil (< 640 px): pantalla completa con el alto del
`visualViewport`; cerrada sigue montada (`inert`). Atajo ⌘/Ctrl + J. Las barras de acción pegadas al fondo se
registran con `ref={assistantClearanceRef}` y publican `--assistant-lift` (la burbuja y los toasts suben).

## Movimiento

Primitivas en `src/motion` (presets, `FadeIn`, `Reveal`, `SkeletonSwap`, `PageTransition`). Reglas:

1. **Solo `opacity` y `transform`**; nada de animar width/height/top/left. Entradas 200–400 ms con `ease.outExpo`;
   salidas 120–200 ms.
2. Usar siempre `m.*` (LazyMotion `strict`; `domMax` llega en un chunk diferido).
3. **Movimiento reducido**: `MotionConfig reducedMotion="user"`; el CSS reduce animaciones; Lenis y el parallax no se activan.
4. Overlays Radix animan con CSS por `data-state` (`anim-*`). **Entre rutas**: SIN View Transitions (bloquean
   clics); `.page-enter` (CSS, 180 ms). El skeleton reserva el mismo alto del contenido (sin CLS).

## Datos

- **`lib/api-client.ts`**: `api.get/post/put/patch/delete(path, …)` contra `/api` (`API_BASE` de `lib/env.ts`),
  `credentials: 'include'`, JSON o `FormData`. Devuelve `data` del sobre (validado si se pasa `schema`) o lanza
  `ApiError` (`status`, `code`, `message`, `details`). Un 401 llama a `onUnauthorized`, que anula la sesión.
- **Claves**: `lib/query-keys.ts` (no escribir claves a mano). **Frescura** (`lib/stale-times.ts`): properties
  5 min, leads 1 min, escalations 0, users 30 min, tenantSettings 1 h, session 5 min, default 30 s; sin
  reintentos para 4xx.
- **Mutaciones**: toast de error automático salvo `meta: { silentError: true }`; `meta.successMessage` da uno de éxito.
- **Tiempo real**: UNA conexión SSE por pestaña (`lib/event-bus.ts`); cada pantalla usa
  `useEventBus({ events, onEvent, onReconnect })`: se abre con el primer suscriptor y se cierra con el último,
  backoff exponencial (máx. 30 s) y pausa con la pestaña oculta salvo `background: true`.
- **Avisos en todo el panel**: `features/inbox/inbox-alerts.tsx` y `features/appointments/appointment-alerts.tsx`.

## Autenticación y permisos

La web usa la matriz ÚNICA de `@inmobiliaria/contracts` (`features/auth/permissions.ts` delega en
`roleHasPermission`; `usePermissions()` da `can`, `canSee`, `isAdmin`, `canWrite`). Las rutas no permitidas lanzan
`notFound({ routeId: rootRouteId })`: la misma 404 que una ruta inexistente. Menú, paleta y precarga filtran por
permiso. Valores enmascarados por la API (`isRedacted`) se muestran sin acciones de contacto. La API valida de
nuevo todo ([PERMISOS](../seguridad/PERMISOS.md)).

- Better Auth en `/api/auth/*` (`authClient` solo en pantallas de auth). **Sesión**: `GET /api/auth/get-session`
  con `fetch` directo (`features/auth/session.ts`), validada con `authSessionSchema`.
- **Sin registro público**: la API no monta `POST /auth/register-tenant` salvo con `AUTH_PUBLIC_REGISTRATION=true`
  (pruebas). Las inmobiliarias envían una SOLICITUD en `/publica-con-nosotros` y el equipo crea la cuenta.
- **Seguridad** ([CONTROLES](../seguridad/CONTROLES.md)): login con alerta genérica y bloqueo, paso 2FA
  (`two-factor-step.tsx`), medidor `password-strength.tsx`, Mi cuenta › Seguridad; `/security-setup` si la 2FA es
  obligatoria y falta; después `/aceptar-terminos?redirect=…` si la sesión trae `legalAcceptanceRequired`.
  `meta robots` noindex en `_app`, `_auth`, `/security-setup` y `/aceptar-terminos`.
- **Guardas** (`features/auth/guards.ts`): `requireSession` (→ `/login?redirect=<ruta>`), `redirectIfAuthenticated`,
  `requirePermission(session, permiso)`.

## Encabezado y barra de herramientas (patrón único de listados)

1. **`PageHeader`**: título + descripción; sus `actions` solo para indicadores o páginas SIN listado (el botón
   principal de un listado NO va aquí).
2. **Filtro por estado** (opcional): `StatusFilter` (chips con conteo).
3. **`DataToolbar`** (`components/ui/data-toolbar.tsx`) con espacios fijos `search` · `filters` · `actions` · `sort` ·
   `view` · `primary` · `footer` (chips de filtros activos); controles de 40 px. Con el contenedor ≥ 56rem
   (container query `@4xl`) va en una línea; más angosto, fila 1 = búsqueda + principal y fila 2 = filtros +
   orden/vista; en móvil el texto del principal queda solo para lectores de pantalla.
4. Contenido: tarjetas o lista (`Table`, ocultando columnas secundarias en móvil) y `PaginationBar`. Vista, filtros,
   búsqueda, orden y página viven en la URL (`validateSearch` sin Zod; los valores por defecto no se escriben).

## Formularios: alineación

**Regla: campos en la misma fila se alinean por arriba; la ayuda va debajo del control y no desplaza a los hermanos.**

- Filas de campos: rejilla o flex con `items-start` (nunca `items-end`); `FormField` lleva `content-start`. Ayuda y
  error DEBAJO del control.
- Botón de un campo: junto al CONTROL, en una fila `flex items-start gap-2` dentro del campo, de su misma altura (40 px).
- Campos cortos (minutos, cantidades, códigos): ancho fijo (`w-24`). Encabezados con acción a la derecha y
  subtítulo: la acción se alinea con el TÍTULO (`items-start`). Controles de una barra: misma altura. Rejilla con
  texto sin cortes: `grid-cols-[minmax(0,1fr)]`.

**Prueba permanente**: `apps/e2e/tests/layout-alignment.spec.ts` (detector en `apps/e2e/tests/support/alignment.ts`)
recorre panel, consola, lo público y los diálogos principales a 1440 y 390 px y falla con desfases de más de 2 px,
alturas distintas, campos cortos estirados o scroll horizontal. `LAYOUT_REPORT=<archivo>` y `LAYOUT_SHOTS=<carpeta>`
guardan resultados y capturas; las excepciones van en `EXCEPTIONS`.

## Menús de acciones: «⋯» y clic derecho

Una fila o tarjeta ofrece sus acciones en DOS sitios con el MISMO contenido: el botón «⋯» y el clic derecho propio
(también pulsación larga, tecla de menú y Mayús+F10). La lista se arma UNA vez y se pasa a los dos.

- **`components/ui/context-menu.tsx`**: primitivo sobre Radix Context Menu con el aspecto de `DropdownMenu`
  (`menu-styles.ts`); añade tecla de menú / Mayús+F10 y respeta el menú del navegador con texto seleccionado.
- **`components/ui/action-menu.tsx`**: menú DECLARATIVO. `ActionMenuEntry` = `item` (icono, texto, `onSelect` o
  `render`, `disabled`, `destructive`), `separator`, `label`, `radio`. `tidyEntries([...])` acepta `false`/`null`.
  `ActionDropdownMenu` pinta el «⋯» y `ActionContextMenu` envuelve UN elemento con `asChild`.

Patrón: un hook `features/<módulo>/use-<cosa>-actions.tsx` reúne permisos, estado, mutaciones y diálogos y devuelve
`{ entries, dialog }`; la tarjeta envuelve su elemento con `<ActionContextMenu entries={entries}>`, pone un
`<ActionDropdownMenu entries={entries} trigger={…} />` y renderiza `{dialog}`.

- Paridad de permisos: cada entrada se incluye solo si el rol puede hacerlo. Si el contenido cambia de ancho
  (`contentClassName`), pasar `menuWidth`.
- Usos: `use-property-actions.tsx`, `use-lead-actions.tsx`, `use-owner-actions.tsx`, `use-appointment-actions.tsx`
  (con `components/shared/row-actions-menu.tsx`) y la Bandeja (`features/inbox/components/use-chat-actions.tsx`,
  `row-menu.tsx`). Pruebas: `tests/components/ui/context-menu.test.tsx` y `tests/features/*/**/*row-menu.test.tsx`.

## Cómo añadir una página

1. Crear `src/routes/_app/<seccion>.tsx`; el plugin regenera `routeTree.gen.ts`.
2. Definir la ruta con `createFileRoute('/_app/owners')({ staticData: { crumb }, beforeLoad: requirePermission(...)
   (si aplica), head: título «… · Bizzgrowth ARM», component })`.

3. Datos: `queryOptions` en `features/<dominio>/queries.ts` con `queryKeys` y `STALE_TIMES`; para precargar,
   `loader: ({ context }) => context.queryClient.ensureQueryData(opts)`.
4. UI: `PageHeader` + `DataToolbar` + contenido; `Skeleton` del mismo tamaño; `EmptyState`; escrituras detrás de `can(...)`.
5. Si es un módulo del menú, añadirlo a `features/shell/nav-items.ts` (con `permission` si es restringido).
6. El componente se separa en su propio chunk (`autoCodeSplitting`); no importes código pesado desde
   `beforeLoad`/`validateSearch` (iría al bundle inicial).

## Rendimiento

- Code splitting por ruta y precarga al pasar el ratón (`defaultPreload: 'intent'`); chunks estables `react` y
  `tanstack`; MapLibre y dnd-kit solo en los chunks de sus rutas.
- Fuera del bundle inicial: Zod y el barril de contracts, cliente de Better Auth, sonner, Radix Tooltip, Lenis,
  `domMax` de motion, paleta de comandos, MapLibre, MSW. `validateSearch` sin Zod; `@inmobiliaria/contracts` es
  `sideEffects: false` y expone `@inmobiliaria/contracts/guards` (sin Zod) para el cliente HTTP.
- **Presupuesto del arranque**: JS y CSS en gzip, valores en `build-plugins/bundle-budget.ts` (panel y entrada
  pública, cada uno el suyo). Mide la entrada + sus imports estáticos en CADA build y **el build falla** si se
  supera (también la imagen Docker). Si falla: diferir lo nuevo (`import()`, ruta o `lazy`), no subir el
  presupuesto. Prueba: `tests/build-plugins/bundle-budget.test.ts`. Un módulo entra ENTERO en el chunk donde cae:
  lo que corre al arrancar (guardas, `head`/`beforeLoad`/`validateSearch`) no debe importar de `lib/utils.ts`
  (trae tailwind-merge) → usar `lib/safe-redirect.ts` y `lib/slug.ts`.
- **CSS por entrada**: el panel carga `styles/index.css` (Tailwind escanea `src/`) y la entrada pública
  `styles/public.css` (`source(none)` + `@source` solo de lo que pintan las páginas públicas); si una página
  pública usa un módulo de otra carpeta, añadir su `@source` (`tests/styles/public-css-sources.test.ts`).
  Las fuentes nunca se incrustan en base64 (`build-plugins/css-options.ts`); un degradado o medida arbitraria que
  solo usa un módulo diferido va como clase propia en su CSS; NO se separan utilidades de Tailwind en hojas por chunk.
- **Zod sin JIT** (`main.tsx`): `globalThis.__zod_globalConfig = { jitless: true }`, sin importar Zod al arranque.

### Rendimiento con muchos datos

Medir con mocks de volumen grande (`?mockVolume=large`, `src/mocks/volume`).

- **Virtualización** (`@tanstack/react-virtual`): conversación del lead (`leads/components/message-thread.tsx`),
  rejilla del portal (`portal/portal-virtual-grid.tsx`, desde 48 inmuebles) y tablas desde 60 filas
  (`components/shared/use-virtual-table-rows.ts`).
- Listados paginados: `keepPreviousData`, precarga de la página siguiente (`usePrefetchNextPage`), filas memoizadas y
  búsqueda en el servidor con espera de 300 ms (`SEARCH_DEBOUNCE_MS`).

### Fotos en redes lentas

El visor (`components/ui/lightbox/`) nunca muestra un recuadro gris: `progressive-photo.tsx` pinta al instante la
versión que la página ya tiene (`sources.ts › previewOf`) o la más liviana, difuminada, y la cambia con fundido
por la nítida tras `decode()`. La foto actual va primero con `fetchpriority=high`; la tira (`use-strip-queue.ts`) y
la precarga de vecinas (`use-neighbor-preload.ts`) esperan; en la ficha las 4 secundarias van con `fetchpriority=low`.
Al desmontar se quitan `src`/`srcset` (y `/media` no pasa por el Service Worker, para poder cortar la descarga).
`lib/responsive-image.ts › networkImageCap`: ahorro de datos o 2G → hasta 640 px (sin precarga), 3G → 960.

### Pre-render

- Tras el build se compila `src/prerender.tsx` y se ejecuta en un proceso hijo (`prerender-runner.ts`) sobre
  happy-dom. Salida (`build-plugins/prerender.ts`): `dist/portal.html` (`/`), `publica.html`, `terms.html`,
  `privacy.html`, `aviso.html`, `transmision.html` y `guardados.html` = index.html + HTML de la ruta en `#root`
  (`data-prerender`), con título, descripción, CSS y `modulepreload`.
- **Arranque diferido**: en los HTML pre-renderizados y en los documentos de `/p/*` la entrada es `/entry-defer.js`
  (`data-entry` = la entrada real, `data-preload` = sus imports estáticos): espera a `load` **y** a
  `first-contentful-paint` (respaldo: 3 s tras `load`) y solo entonces importa la entrada, para no competir con la
  LCP. Antes de hidratar, los enlaces son `<a href>` normales y el buscador envía `GET /?q=…` (sin JS).
- `main.tsx` **hidrata** (`hydrateRoot`) solo si `data-prerender` coincide con la ruta Y no hay query; si no,
  render normal. `index.html` no cambia (SPA y SEO de `/p/*` por la API). Caddy entrega cada HTML solo en su ruta
  exacta (bloques `@pre_*` del Caddyfile) y `vite preview` igual (`prerenderPreview`).
- `VITE_PUBLIC_SITE_URL` (build; en Docker, `ARG` en `Dockerfile.web`): con dominio → canonical y `og:image`
  absolutos; vacía → sin canonical. Entrega: `.br` y `.gz` de todo archivo de texto (Caddy `precompressed br gzip`);
  assets con hash `immutable` solo si existen (uno inexistente → 404 `no-store`).

### Entrada pública

`src/public-app`: islas en portal, legales y «Publica con nosotros»; catálogo y ficha sobre esqueletos que la API
completa en `GET /seo/p/*` con datos incrustados y la foto LCP con `preload` de prioridad alta (`public-shell.ts`
en el build, `modules/public/shell.ts` en la API). Marca `<html data-public>`: las páginas públicas usan solo
Newsreader + Inter (Plus Jakarta Sans no se descarga); Newsreader se precarga en portal, «Publica con nosotros» y
catálogo.

- **Lo que solo se ve en un ancho, solo se pinta en ese ancho** (`public-catalog/use-wide.ts`): collage del catálogo
  y tarjeta de contacto de la ficha (≥ 64rem) o barra fija (< 64rem). El mapa de la ficha se monta al acercarse
  (`use-near-viewport.ts`).

## Service Worker (`src/sw`)

- Propio, sin Workbox. `src/sw/service-worker.ts` se compila como `/sw.js`; `build-plugins/delivery.ts` le inyecta
  la lista de precache y la versión (hash del build). Reglas puras y probadas en `src/sw/strategy.ts`.
- Estrategias: documentos → red primero (sin red, el index.html guardado); `/assets/*` → caché primero; shell →
  precache versionado. **Nunca** pasa por el SW: `/api/*`, `/auth/*`, `/seo/*`, `/media/*`, URLs con query (firmadas),
  peticiones con `Range`, métodos ≠ GET ni otros orígenes.
- Actualización: `register('/sw.js', { updateViaCache: 'none' })` (Caddy lo sirve `no-cache`), `skipWaiting` +
  `clients.claim`; ante un chunk inexistente, `vite:preloadError` recarga una vez (`src/lib/service-worker.ts`).
  Solo en producción.

## Portal público (`/`)

Portal inmobiliario para **comprar y arrendar**. Sin registro, sin planes y sin nada del panel (ni enlace a
`/login`): igual con o sin sesión.

- **Composición**: hero con foto (`public/img/portal`; `fetchpriority="high"` = LCP) y buscador (Todo / Comprar /
  Arrendar + ciudad, barrio o código). Sin filtros: «Explora por ciudad», «Destacados», «Recién publicados» y «Todos
  los inmuebles»; con filtros, directo a resultados. Rejilla 1 → 2 (≥ 640) → 3 (≥ 1024) → 4 (≥ 1536).
- **Datos**: `GET /public/portal/properties` (página + facetas) y `/highlights`; solo `active` y completas de
  inmobiliarias con catálogo habilitado (vistas `public_catalog_*`, rol `app_public`). `/p/:slug` usa el mismo
  listado con `tenant` fijo.
- **Filtros en la URL** (`features/public-catalog/search.ts`, sin Zod): `q`, `operationType`, `propertyType`, `city`,
  `zone`, precio, `bedroomsMin`, `bathroomsMin`, `parkingMin`, `areaMin/areaMax`, `stratum`, `sort`, `view` (`cards` | `list`).
- **Barra única** (`portal/portal-toolbar/`, fija, controles de 40 px; ≥ 1024: Tipo · Habitaciones · Precio · Filtros |
  Orden · Vista) y **tarjeta** (`portal/portal-card.tsx`).
- **Ficha** (`/p/:slug/propiedades/:id`): galería → título y ubicación → precio → datos clave → descripción →
  ficha técnica → amenidades → video → mapa y lugares cercanos → similares. Contacto: tarjeta fija (≥ 1024) o barra
  inferior en móvil (`public-catalog/contact-actions.tsx`): «Agendar visita por WhatsApp» (`wa.me` con el mensaje de
  Configuración › General) y «Llamar»; reservada = sin contacto directo.
- **Coherencia ≤ 60 s**: la API responde `public, max-age=30, stale-while-revalidate=20` (micro-caché 10 s).
- **«Publica con nosotros»** (`/publica-con-nosotros`, `portal/partner-page.tsx`, pre-renderizada): formulario de
  SOLICITUD (no crea cuenta) con autorización de datos, campo trampa y reto anti-bots (`captcha-widget.tsx`) →
  `POST /public/portal/partner-requests`. `/inmobiliarias` y `/register` redirigen (301 en Caddy, `redirect` en la SPA).
- **SEO**: título con vocabulario inmobiliario (`portal/seo.ts`); indexables solo `/`, `/publica-con-nosotros`, los
  legales y `/p/*` (`contracts/src/seo.ts`). El pre-render pone canonical, hreflang `es-CO`, OG/Twitter y JSON-LD
  (`build-plugins/seo-head.ts`; datos de `contracts/src/site.ts`); el documento de `/` y de cada búsqueda
  indexable lo completa la API (`GET /seo/inicio`) y `public-app/page-title.ts` no pisa su título ni H1.

## Mapas (`src/features/maps`)

MapLibre GL JS con **teselas, glifos y estilo propios** (`map-style.ts`): mismas capas en claro y oscuro con colores
derivados de los tokens (hex: MapLibre no entiende `oklch()`); navegación limitada a Colombia (`navigationBounds`).
`VITE_MAP_TILES_URL` con un TileJSON usa un servidor externo. Ver [INTEGRACIONES](INTEGRACIONES.md) §13 y
[MAPA-PROPIO](MAPA-PROPIO.md).

- **Carga diferida**: `lazy-maps.tsx` (`LocationMap`) monta el mapa al acercarse; MapLibre, su CSS y su worker
  (chunk propio: CSP `worker-src 'self'`) no entran al bundle inicial. `prefetchMap` descarga en reposo (no con
  ahorro de datos, 2G ni sin WebGL).
- **Accesibilidad**: gestos cooperativos, teclado, buscador combobox ARIA, lista de lugares como alternativa.
- **Piezas**: `LocationPicker` (formulario: buscador, clic, pin arrastrable, «Usar mi ubicación») y
  `PropertyLocation` (lugares cercanos, «Cómo llegar»). **Privacidad**: con ubicación aproximada el catálogo recibe
  ya el punto desplazado; la ficha interna dibuja la MISMA zona (`publicCoordinates` de contracts, id como semilla).

## Desarrollo y pruebas

- `npm run dev --workspace @inmobiliaria/web` (puerto 5180; en Docker lo levanta compose). Sin API:
  `VITE_USE_MOCKS=true` activa MSW (auth + sesión; usuarios demo `admin@demo.co`, `agente@demo.co`, `lectura@demo.co`,
  contraseña `Demo1234`).
- Pruebas (happy-dom + Testing Library) en `apps/web/tests/`: `npx vitest run tests/ruta/archivo.test.tsx
  --maxWorkers=2` dentro de `apps/web`. Lint/tipos: `npx biome check apps/web` y `npx tsc -p apps/web --noEmit`.
