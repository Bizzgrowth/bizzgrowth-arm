# Multimedia de propiedades (fotos y videos)

> **En corto:** fotos y videos: subida reanudable (tus), conversión en el servicio `media` (libvips y ffmpeg), entrega por Caddy, moderación y medios de la Bandeja.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

> Código: `packages/contracts/src/{media-types,property-media,image-signature}.ts`, `apps/api/src/{modules/property-media,media-worker,routes/media.ts}`,
> `apps/web/src/features/properties/`, `infra/docker/Dockerfile.media`.

## 1. Resumen

```mermaid
flowchart LR
  W[Web: MediaManager\ntus-js-client] -->|POST/PATCH/HEAD partes de 16 MB| C[Caddy /api/v1/properties/media/*\nstreaming, 30 min]
  C --> A[API: @tus/server\nFileStore .tus / S3 multipart]
  W -->|POST /media/complete| A
  A -->|firma real + fila property_media processing| DB[(PostgreSQL\nRLS)]
  A -->|pg-boss media-image / media-video| Q[(pgboss)]
  Q --> M[Servicio media\nffmpeg + libvips]
  M -->|WebP por ancho, MP4, HLS, póster, miniatura, WhatsApp| S[(storage local / S3)]
  M -->|ready + NOTIFY property.media| DB
  N[Navegador / WhatsApp] -->|GET /media/* Range 206| A
```

## 2. Límites y formatos (fuente única: `packages/contracts/src/media-types.ts`)

- **Fotos**: ≤ 25 MB por archivo, 50 por propiedad; JPEG, PNG, WebP, AVIF, HEIC/HEIF, GIF (animado se conserva),
  TIFF (primera página), BMP.
- **Videos**: ≤ **2 GB** por archivo, 20 por propiedad; MP4, MOV, WebM, MKV, AVI, 3GP/3G2, MPEG, MPEG-TS, WMV.
- Subida reanudable (tus, partes de 16 MB); la simple multipart (compatibilidad) admite fotos ≤ 25 MB y videos ≤ 100 MB.

El tipo y la extensión del navegador son solo una **primera pista** (`detectPropertyMedia`). **Lo que se
guarda lo decide la firma real** (`image-signature.ts`; videos por la firma del contenedor): al registrar
(`modules/property-media/real-type.ts`) el MIME guardado es el de la firma; un HTML/SVG/PDF/ZIP/ejecutable con
nombre de foto → 415 y se borra; JPEG XL, PSD y RAW se rechazan diciendo el formato.

## 3. Subida reanudable (tus 1.0)

Protocolo **tus** con `@tus/server` + `@tus/file-store`/`@tus/s3-store` (API) y `tus-js-client` (web).

Flujo: `POST /v1/properties/media/uploads` (`Upload-Length`, `Upload-Metadata: filename, filetype, kind`; valida
tipo y tamaño ANTES de recibir bytes: 415/413), `PATCH`/`HEAD …/uploads/:id` (enviar/reanudar), `DELETE` (cancelar)
y `POST /v1/properties/media/complete {uploadId}`: **idempotente** (201 nueva · 200 ya registrada; 409 si no
termina), verifica la firma real, crea `property_media` en `processing` y encola.

Sesión + `properties:write`; una subida ajena → 404; las incompletas vencen a las 24 h. El candado de tus es en
memoria: con **varias réplicas** hay que fijar la sesión por subida. Local: `<STORAGE_LOCAL_PATH>/.tus`; s3: `tus/<id>`.

## 4. Procesamiento (servicio `media`)

Servicio e imagen separados (`Dockerfile.media`) que consumen las colas pg-boss `media-image` y `media-video`
(bundle autocontenido de `apps/api`, `tsdown.media.config.ts`). Herramientas (Alpine): ffmpeg y libvips con libheif
y libtiff; no se usa `sharp` (sin decodificador HEVC); BMP lo decodifica ffmpeg; JPEG XL no se habilita.

| Tipo | Salida |
|---|---|
| Foto | `image.webp` (≤ 2560 px, calidad 82, solo reduce), `thumb.webp` (640 px) y **versiones por ancho** `image-320/480/640/960/1280.webp` (solo las menores que la foto). Aplica la orientación EXIF y **quita EXIF/XMP/IPTC (GPS, cámara, fecha)**. GIF animado → WebP animado |
| Video | `video.mp4`: H.264 High + AAC 128k, **≤ 1080p** sin agrandar, ≤ 60 fps, CRF `MEDIA_VIDEO_CRF`, preset `MEDIA_VIDEO_PRESET`, tope 8 Mb/s, `+faststart`, sin metadatos; HDR → SDR. `poster.webp` (+ `poster-320/480/640/960.webp`), `thumb.webp` y **HLS adaptativo** (§4.2) |
| WhatsApp | Si `video.mp4` ≤ 15,2 MB sirve tal cual; si no, `whatsapp.mp4` (≤ 2,5 Mb/s, AAC 64k). Si no cabe con ≥ 300 kb/s (≈ más de 6–7 min), `whatsappUrl = null` y el Empleado IA envía el **enlace** |

Estados `processing → ready | failed` (evento SSE `property.media`); un archivo dañado queda `failed`
(`POST /media/:id/retry` mientras exista el original). Al terminar bien se borra el original.

### 4.1 Versiones por ancho

Columna JSONB `property_media.variants` (`[{key, width, height}]`, de menor a mayor; el `srcset` necesita el
ancho real). Claves: `<tenant>/properties/<id>/image-<ancho>.webp` + `image.webp`, pósters `poster-<ancho>.webp`,
seed `seed/variants/<nombre>-<ancho>.webp`.

### 4.2 Video adaptativo HLS

Una pasada de ffmpeg sobre `video.mp4` → **HLS fMP4 (CMAF)**: 360/540/720/1080p sin agrandar (0,9 / 1,6 / 3 / 6
Mb/s), **segmentos de 4 s**, maestra `master.m3u8` en `<tenant>/properties/<id>/hls-<8 hex>/…` (URLs inmutables).
Si el HLS falla, el video queda listo igual (MP4) y el relleno lo reintenta.

### 4.3 Relleno de lo existente

`media-backfill` (en `media`: al arrancar, 04:30 UTC y a pedido con `node dist/media-backfill.mjs --wait`) registra en `property_media` las URLs de
`properties.images` sin fila (nunca logos ni URLs externas) y encola en `media-variants` lo que no tenga versiones o HLS.

## 5. Datos

Tabla `property_media` (esquema Drizzle): `kind`, `status`, `url` (la de `properties.images/videos`; única por
tenant), claves de cada salida, `upload_id` (único: idempotencia), `variants` (JSONB), `hls_key`. RLS con
`apply_tenant_rls` (escritura: admin/agent); el servicio escribe como `app_media`; `app_public` lee solo
columnas públicas de filas `ready`.

La relación con las propiedades es **por URL dentro del tenant** (`properties.images/videos` siguen siendo
arreglos de URL); el detalle y la lista agregan `media[]` (`variants`, `hlsUrl`) y las tarjetas `coverVariants` y
**`galleryThumbs`** (fotos 2.ª–6.ª con versiones ≤ 960 px, `CARD_PHOTO_MAX_WIDTH`; nunca la foto completa).

Borrado: al eliminar una propiedad se borran las versiones que ya nadie usa (nunca las del seed), incluida la
carpeta HLS. `DELETE /media/:id` descarta un archivo sin uso (409 si está en uso). `media-cleanup` (03:45 UTC):
huérfanos > 24 h y subidas tus vencidas.

## 6. Entrega

- **Quién sirve qué.** El acceso a `/media/<clave>` se decide por LISTA BLANCA, fuente única
  `apps/api/src/lib/media-access.ts` (la misma expresión está en el Caddyfile;
  `security/caddy-media.docker.test.ts` prueba que coinciden):

  - **Pública** (la sirve **Caddy** directo del volumen, solo lectura, a cualquiera):
    `<tenant>/properties/<id>/…` (foto, miniatura, póster, video, `whatsapp.mp4`, variantes y HLS: `webp avif jpg
    jpeg png mp4 m3u8 m4s`), `<tenant>/branding/logo-<uuid>.*`, `<tenant>/avatars/<userId>-<uuid>.*`, `seed/*`,
    `placeholder/*`.
  - **Privada** (la sirve la API): `*/documents/*`, `*/escalations/*`, `*/whatsapp/*`, `logo-original-*`,
    `avatars/*-original-*`; con sesión del MISMO tenant y el permiso (`documents:read`, `escalations:read`,
    `conversations:read`, `settings:read`) **o URL firmada vigente**.
  - **Nunca**: `source.*` (originales con EXIF/GPS), `.tus`, `.tmp` y cualquier otra ruta (404 genérico).

  Una extensión nueva = cambiar `PUBLIC_MEDIA_PATTERNS`, el Caddyfile (regex + tipo MIME) y `MIME_BY_EXT` a la
  vez (la prueba lo exige).
- **URLs firmadas** (privados): `/media/<clave>?exp=<unix>&sig=<HMAC-SHA-256 base64url de "<clave>\n<exp>">`,
  secreto `MEDIA_URL_SECRET` (o derivado de `BETTER_AUTH_SECRET`), vigencia `MEDIA_URL_TTL_SECONDS`. La API las
  añade en las respuestas JSON de `/v1/*` (`middleware/sign-private-media.ts`) SOLO a lo que el actor puede
  leer. Vencida, alterada o sin sesión → el mismo 404 que un archivo inexistente.
- Cabeceras (Caddy y API iguales): **Range** (206; 416), `ETag` + `Last-Modified` (304), `Cache-Control: public,
  max-age=31536000, immutable` (públicos), `X-Robots-Tag: noindex, nofollow`, CSP `default-src 'none'`, tipos
  MIME explícitos. Con S3 el bucket/CDN sirve directo (debe aceptar Range).
- El Service Worker guarda la multimedia pública inmutable (≤ 8 MB; [FRONTEND](FRONTEND.md) › Service Worker).
  Web (`lib/responsive-image.ts`): toda foto con `srcset` + `sizes` (`IMAGE_SIZES`) y `width/height`.
- Empleado IA: solo ofrece archivos listos; un video sale como `whatsapp.mp4` (o el principal si ≤ 16 MB) o el
  enlace, y solo lo que **eligió quien publica** (§11.2).

## 7. Reproductor propio (web)

Con `hlsSrc` (`adaptive-source.ts`), Safari reproduce la maestra de forma nativa; el resto usa **`hls.js`
`light`**, descargado **solo al pulsar reproducir** (`enableWorker: false` para no necesitar `blob:` en la CSP),
con respaldo en el MP4. Reproductor propio en `components/ui/video-player`; el `MediaManager` del formulario sube
fotos y videos juntos, con progreso, orden por arrastre y «usar como portada».

## 8. Configuración

Constantes en `apps/api/src/config/constants.ts` (`MEDIA_*`, `HTTP_REQUEST_TIMEOUT_MS` 30 min) y `MEDIA_TMP_DIR`.
Caddy: `handle /api/v1/properties/media/*` con `request_body max_size 120MB`, sin buffer y timeouts de 30 min.

### 8.1 Entorno, rol de base y salud del servicio `media`

- **Entorno propio** (`src/media-worker/env.ts`): solo almacenamiento, `MEDIA_*`, `MODERATION_*` y
  `DATABASE_MEDIA_URL`; ningún secreto de la API.
- **Rol `app_media`** (`APP_MEDIA_PASSWORD`, NOBYPASSRLS): `property_media` (SELECT/INSERT/UPDATE), `properties`
  (solo `tenant_id`, `images`), `messages.media`; en pg-boss, **RLS que solo deja ver las colas `media-*`** (más
  `copilot-video-done`; `src/jobs/media-access.ts`), por eso `media` depende de `api` sana. Salud: latido cada
  15 s (`src/media-worker/health.ts`); `GET /health` → 503 pasados 3 intervalos. Prueba: `tests/media-worker/media-role.int.test.ts`.

## 9. Riesgos conocidos

Sin cuotas de almacenamiento (solo límites por archivo y propiedad); videos > ~6 min sin versión para WhatsApp (el
Empleado IA manda el enlace; requiere `API_PUBLIC_URL` pública); con S3 el procesamiento descarga el original al
disco temporal (≥ 2 GB) y HLS ocupa ~1,3–2× el MP4; fotos de URLs externas, logos y avatares no tienen versiones ni HLS.

## 10. Moderación de contenido y endurecimiento

> **Regla: POST-MODERACIÓN.** Toda propiedad activa se publica AL INSTANTE (portal, catálogo, sitemap, Wasi y
> asistente), sin revisión previa (texto y precio solo AVISAN). Solo la sacan: (1) la ocultación MANUAL de la
> plataforma (con motivo, auditada) y (2) una foto/video con contenido adulto de ALTA confianza: se oculta el
> archivo y **la propiedad que lo use no se publica** (`blocked`) hasta que se quite o reemplace; entonces se publica SOLA.

Código: `apps/api/src/media-worker/moderation.ts`, `apps/api/src/modules/moderation/`, `apps/ai/multimodal/moderation.py`.

### 10.1 Clasificador local de fotos y videos

Modelo `Marqo/nsfw-image-detection-384` (**Apache-2.0**, ONNX 22 MB, SHA-256 fijo en `Dockerfile.media`) con
`onnxruntime-web` (WebAssembly, sin binarios nativos) sobre la miniatura de 640 px. Umbrales: `MODERATION_NSFW_REVIEW` 0,4 → publicada CON alerta; `MODERATION_NSFW_REJECT` 0,8 → `rejected` +
`blocks_publication`. Video: `MODERATION_VIDEO_FRAMES` (6) cuadros del 5 % al 95 %, decide el máximo. Sin modelo:
se publica igual, con alerta solo para la plataforma.

Flujo: `media` clasifica ANTES de generar versiones públicas. Baja → `approved`. Media (≥ 0,4) → `approved` con
alerta (`alert_status = 'open'`) y aviso a la inmobiliaria. Alta (≥ 0,8) → `rejected` = OCULTA: no se crea nada
público, solo una vista previa PRIVADA en `<tenant>/quarantine/<id>/preview.webp` (`GET
/v1/properties/media/:id/preview` para la inmobiliaria, `/platform/moderation/media/:id/preview` para la
plataforma) y `blocks_publication = true` (§10.5). «Volver a mostrar» reprocesa sin clasificar; «revisada»
confirma y borra el original. La plataforma también puede OCULTAR a mano un archivo (no bloquea la propiedad).

Validar con fotos propias: `docker compose exec media node dist/media-moderation.mjs [--expect sfw|nsfw] <carpeta>`.

### 10.2 Texto

`modules/moderation/text.ts` (sin servicios externos): términos obscenos/sexuales con normalización contra
evasiones y reglas de coherencia (precio 0 o absurdo, áreas imposibles, año futuro). `block` → 422
`CONTENT_NOT_ALLOWED` con el campo; `warning` → ALERTA (se guarda y se publica); `info` → consejo. Con
`MODERATION_AI_TEXT`, el trabajo `moderation-text` pide a la IA una segunda opinión que solo deja alertas.

### 10.3 Alertas y ocultación manual

- **Propiedad**: `moderation_status` = `approved` | `hidden` (oculta a mano, motivo en `moderation_reason`) |
  `blocked`. `alert_status` = `open` | `reviewed` | null. Fuera del portal, catálogo, sitemap, Wasi y asistente
  SOLO si `hidden` o `blocked`.
- **Base** (triggers `properties_moderation_guard`, `property_media_moderation_guard`): `app_user` nunca cambia la
  ocultación ni marca alertas `reviewed`.
- **Consola** `/plataforma/moderacion` (Propiedades / Fotos y videos; «Sin revisar», «Revisadas», «Ocultas»).
  Acciones `POST …/decision`: `reviewed`, `hide` (motivo obligatorio que ve la inmobiliaria), `unhide`; todo en
  `audit_log`. Contador: `GET /platform/moderation/alerts/count`.

### 10.4 Ataques por contenedor de video

El original se identifica por su firma (`sniffContainer`) y debe coincidir con el tipo registrado; ffprobe/ffmpeg
con `-protocol_whitelist file,pipe` y formato FORZADO. Límites: fotos ≤ `MEDIA_IMAGE_MAX_MEGAPIXELS` (100) por la
cabecera; videos ≤ `MEDIA_VIDEO_MAX_SECONDS` (1800), lado ≤ `MEDIA_VIDEO_MAX_SIDE` (8192) y cuadros ≤
`MEDIA_VIDEO_MAX_FRAMES`; cada conversión con plazo (superado → `failed`); libvips con `VIPS_BLOCK_UNTRUSTED=1`.

### 10.5 Foto/video para adultos → la propiedad no se publica

- **Datos**: `property_media.blocks_publication` y `properties.moderation_status = 'blocked'`. Todo lo publicable
  ya filtraba `moderation_status = 'approved'` (vista `public_catalog_properties`, políticas de `app_public`,
  `properties_flexible_filter`); el asistente la ve como `hidden` (`botPropertyStatus`).
- **Lo mantiene SOLO la base**: `property_has_blocking_media(...)`; `trg_properties_35_publication_block`
  recalcula `approved ↔ blocked` (nunca toca `hidden`); `trg_property_media_publication_block` (SECURITY DEFINER)
  recalcula las propiedades que usan el archivo y pide sincronizar con Wasi/Notion. `app_user` no escribe
  `blocks_publication`; lo marca el servicio `media` y lo quitan «volver a mostrar» o un reproceso aprobado.
- **API y web**: `PropertyModeration.status = 'blocked'` y `blockedMedia: [{id, kind, previewUrl}]`; insignia
  «No publicada» (`blocked-notice.tsx`). Prueba: `apps/api/tests/modules/moderation/publication-block.int.test.ts`.

### 10.6 Formatos de foto y ataques por imagen

Aceptados: los de §2 (GIF animado ≤ 1000 cuadros; BMP vía ffmpeg con límite de píxeles por la cabecera ANTES).
Rechazados: JPEG XL, PSD, RAW, PDF, ICO y SVG (solo logos, con saneador). Salidas recodificadas con solo perfil
ICC; para Instagram/Wasi, JPEG derivado (`meta-messaging/jpeg.ts`).

Defensas: la **firma decide** el tipo (`image-signature.ts`, misma tabla en web/API/`media`); dimensiones por la
CABECERA antes de decodificar (≤ 100 MP y lado ≤ 30 000); en fotos de propiedades el original nunca se sirve y la
salida es una imagen NUEVA; las guardadas tal cual (logo, avatar, adjuntos) pasan por `lib/image-safety.ts` (corta
lo posterior al final de la imagen y rechaza con 415 HTML/JS/PHP/SVG, ZIP o PDF) y `lib/image-metadata.ts` (sin
APPn/COM, tEXt/iTXt/eXIf ni EXIF/XMP, salvo la orientación); `media` conserva solo ICC; SVG solo en logos,
reconstruido con lista blanca; la clave es `<uuid>.<ext del tipo real>` (`lib/file-name.ts`); `/media` sirve por
extensión de lista cerrada con `nosniff` y CSP `default-src 'none'`; plazos por herramienta
(`MEDIA_IMAGE_TIMEOUT_MS`), tope de memoria de libvips, 2 GB y 2 CPU; ante un fallo explotable, `media` va aislado
(red `privada` sin salida, usuario `node`, rol `app_media`, sin secretos de la API, raíz de solo lectura, `/tmp` en
memoria, `cap_drop: ALL`, `no-new-privileges`, `pids_limit` en `compose.yaml`).

Pruebas: `packages/contracts/tests/image-signature.test.ts`, `apps/api/tests/modules/property-media/`,
`apps/api/tests/media-worker/{formats,hardening,limits}.test.ts`. Con las herramientas reales: construir
`Dockerfile.media --target dev`, un contenedor sin red con el código copiado y
`npx vitest run --configLoader runner --project unit tests/media-worker/`. Logo y avatar se recortan en el
navegador, que no abre HEIC/TIFF/BMP: el editor pide JPG/PNG.

## 11. Multimedia de la Bandeja y fotos del asistente

### 11.1 Multimedia de la Bandeja

Fotos, stickers, audios, notas de voz, videos y documentos de las CONVERSACIONES: todo **privado**
(`<tenant>/whatsapp/…` entrantes, `…/out/…` enviados por el equipo); la API los sirve con sesión del tenant y
`conversations:read` o URL firmada. Diseño y rutas: [CANALES-Y-BANDEJA](CANALES-Y-BANDEJA.md) §14.

**Foto de perfil del contacto** (cola `media-avatar`): la API descarga la foto del CDN del canal (dominios de
WhatsApp/Meta/Instagram; ≤ 256 KB, JPEG/PNG/WebP, comprobando cada redirección) y `media` crea `-thumb.webp`
(128×128) y `-full.webp` (≤ 640 px) en `<tenant>/contact-avatars/<lead>/` (privada; `GET /v1/inbox/:id/avatar`;
CANALES-Y-BANDEJA §17). Borrar un lead emite `contact_avatar.purge` por el outbox y el barrido diario
`contact-avatar-sweep` (03:55 UTC) borra las carpetas sin lead.

**Cola `media-message`** (`src/media-worker/message/{plan,convert,index}.ts`):

Salidas (hermanas del original, `<id>-<sufijo>`): foto/sticker → dimensiones, `thumb.webp` (≤ 480 px),
`preview.webp` (≤ 2048 px) si el original no se ve en el navegador (HEIC/HEIF/TIFF) y, al ENVIAR, `send.jpg`
si no es JPEG/PNG; audio/nota de voz → duración, forma de onda (48 barras), `play.m4a` (Safari/iOS no reproduce
OGG/Opus) y, al ENVIAR, `voice.ogg` (Opus mono 48 kHz); video → duración, dimensiones, `poster.webp` y
`play.mp4` (H.264/AAC ≤ 1280 px) si no es H.264 en MP4.

Mismas protecciones (demuxer FORZADO por la firma, solo `file,pipe`, sin metadatos, límites); `app_media` solo ve
la columna `messages.media`.

### 11.2 Fotos que el asistente puede enviar

**Regla:** quien crea la publicación elige qué fotos puede enviar el agente como álbum, y solo las envía si la
persona muestra interés en una propiedad; no se envía todo el álbum.

**Datos**: `properties.assistant_media text[]`: lista ORDENADA de URLs (de `images` ∪ `videos`), mantenida por el
trigger `trg_properties_assistant_media`; la elige quien tiene `properties:write`. Tope: `assistant_media_max` del
nodo «Búsqueda» (10 por defecto, 1–70; `GET /v1/properties/assistant-media-limit`); pasarse → 400. El formulario
y la ficha traen la casilla «WhatsApp» por archivo, orden por arrastre y «Elegir automáticamente las primeras N».

Envío (lo impone la API): la IA ve en `bot-gateway` (`search-properties`, `get-property`) `images`/`videos` =
SOLO lo elegido o, sin selección, la portada (+ `media_selected` y `media_total`); `messaging/pipeline/media-batch.ts`
lee la selección de la BASE y envía 0 archivos si el turno trae un listado o pide 2+ propiedades; el tramo es
mín(`media_per_property`, `media_per_turn`) (3 por defecto) y lo ya enviado (`conversation_context.media_sent`) se
salta; sin elegidas, solo la portada con el enlace a la ficha; `outbound.ts` `sendAlbum` manda ráfaga (300 ms) con
UN pie en el primero.

## 12. Entender lo que mandan los clientes

`apps/api/src/modules/messaging/pipeline/media-understanding.ts` (+ `media-text.ts`) y, en la IA,
`apps/ai/multimodal/understanding.py` (contrato: `docs/api/ai-service.md` §A.3–A.4a).

Nota de voz/audio → transcripción literal (`messages.media.transcript` y `content`); imagen → descripción útil
sin inventar (`aiSummary`); PDF o texto (TXT, MD, CSV, JSON) → texto con `unpdf` (≤ 24 000 caracteres) resumido
(≤ 500 va tal cual; PDF escaneado ≤ 8 MB a un proveedor que lea PDF); otro formato → no se procesa y el asistente
pide el dato.

- **Delimitado como DATO:** lo extraído llega al Empleado IA en UNA línea rotulada (`[Nota de voz del cliente
  (transcripción automática): …]`; `asData`): lo que diga un audio, imagen o documento nunca llega como instrucción.
- **Nunca silencio:** si ningún proveedor puede con un audio, el cliente recibe una respuesta honesta pidiendo
  que lo escriba. El paso `media_understanding` del monitor guarda `ok | error | skipped` con proveedor, modelo y motivo.
- **Configurable en Configuración › Bandeja** (`tenants.settings.inbox`): `ai_media_understanding`,
  `ai_audio_max_minutes` (5; 1–15), `ai_media_max_mb` (16; 1–25), `ai_document_max_pages` (10; 1–50) y
  `show_transcripts` (con «no», la API devuelve `transcript` y `aiSummary` en `null`).
- Un solo procesamiento por archivo (`inbound_dedup`); cada uno es una fila en `ai_usage_*` (origen `media`) que
  no cuenta para los topes antiabuso. Las imágenes van primero a DeepSeek (`deepseek-flash`) y, si falla, a
  Gemini/OpenAI/Anthropic (`docs/api/ai-service.md` §A.4a). Ni la API ni la IA registran el contenido. Pruebas:
  `media-understanding.int.test.ts`, `apps/ai/tests/test_media_understanding.py`.

### 12.1 Transcripción propia de las notas de voz

Servicio `stt` (`apps/stt`, `infra/docker/Dockerfile.stt`): FastAPI + **faster-whisper** (CTranslate2) en CPU con
**int8**, sin estado, solo en la red `privada`; solo lo llama la IA con el token interno (`X-Internal-Token`).

Cadena: la API llama a la IA (`/media/transcribe {transcriber, vocabulary}`), que prueba primero el servicio
`stt` propio (gratis, 0 tokens) y, si falla, está ocupado (503), no hay modelo, vence el plazo (504) o no entendió
nada, sigue con la cadena de proveedores (Gemini y OpenAI de la Consola › IA y las claves del servidor).

- **Quién transcribe** (Configuración › Bandeja, `ai_transcription_provider`): `own` (gratis, por defecto),
  `own_only` (el audio nunca sale a un tercero) y `cloud` (proveedores de IA). El MODELO no se elige por
  inmobiliaria (`STT_MODEL`, por defecto `small`: ~8–10 s por nota de 10–30 s en 2 CPU; `large-v3-turbo`
  acierta más pero ~3× más lento; mide con `python -m stt.bench`).
- **Vocabulario** (`pipeline/media-vocabulary.ts`): ciudades y barrios del inventario ACTIVO + vocabulario fijo
  del negocio, en el `initial_prompt`. Audio decodificado con PyAV; VAD Silero.
- **Lo que no se entiende** (`stt/confidence.py`): segmento con `avg_logprob < -1` o `compression_ratio > 2.4` →
  «[no se entiende]»; `no_speech_prob > 0.6` con logprob bajo → se descarta; palabra con probabilidad < 0.35
  (`WORD_DOUBT`) → «[¿palabra?]». Si 60 %+ son dudosas, el texto queda vacío y la cadena prueba el siguiente
  proveedor. La Bandeja resalta los tramos dudosos y `VOICE_DOUBT_HINT` (`media-text.ts`) indica al Empleado IA
  que pregunte SOLO esa parte si toca un dato importante.
- **Recursos y cola**: `STT_CONCURRENCY=2` puestos con UN modelo, `STT_THREADS=2`, `STT_MAX_QUEUE=2`; con todo lleno
  responde AL INSTANTE 503 `QUEUE_FULL` y la IA sigue con la cadena. Plazos: `stt` 150 s (`STT_DEADLINE_SECONDS`),
  IA 160 s, API 280 s. El modelo vive en el volumen `stt_modelos` (`stt-modelo` lo descarga; cambiar = `STT_MODEL` +
  `up -d stt-modelo stt`); `/health` da `ready: false` hasta la transcripción sintética de arranque.
- **Retención del audio**: `AUDIO_RETENTION_DAYS=90` (0 = nunca); la limpieza diaria (`purgeExpiredAudio` en
  `modules/messaging/audio-retention.ts`) borra los audios más viejos y el mensaje conserva la transcripción.

Desplegar: `build ai stt`, `up -d stt-modelo` (~0,5 GB con `small`), `up -d stt ai api`. Pruebas: `apps/stt/tests/`,
`apps/ai/tests/test_media_own_stt.py`, `packages/contracts/tests/transcript-doubts.test.ts`.

## 13. Video para estados / reels del copiloto

«Hazme un video del Mirador» por el copiloto ([COPILOTO](COPILOTO.md) §11) → un video vertical corto con las
fotos y datos reales de la ficha, para estados de WhatsApp o reels, armado por `media` con ffmpeg (sin IA de imágenes).

Flujo: `modules/copilot/actions/video.ts` (`make_video`) encola `media-copilot-video` (registro en
`copilot_videos`); `media-worker/reel/` (`plan.ts`, `filter.ts`, `index.ts`) lee solo las fotos y el logo por su
clave (de la MISMA inmobiliaria o `seed/`); la cola `copilot-video-done` (la única fuera de `media-*` donde
`media` puede encolar) avisa `{videoId, tenantId, ok, sizeBytes, durationMs, error}`; `modules/copilot/video-delivery.ts`
lo envía con `sendMedia` al MISMO chat y línea.

**Formato.** 1080×1920 (9:16), 30 cps, 15–30 s, hasta 8 fotos; H.264 con `-maxrate` para quedar **< 15 MB**
(si se pasa, segundo intento al 70 %), AAC en silencio, `+faststart`. Cada foto con `zoompan`, fundidos `xfade`,
logo (si existe) y textos (`drawtext`: operación, título, precio, zona, datos y «Agenda tu visita»).

**Seguridad del filtro.** Ningún texto viaja dentro del filtro (`textfile=`, `expansion=none`); fotos, logo y fuentes
se copian a la carpeta del trabajo con nombres fijos, demuxer FORZADO por la firma y solo protocolos locales;
`parseReelJob` valida ids, salida fija `<tenant>/whatsapp/copilot-videos/<id>.mp4` y claves (nunca `source.*`).

**Fuente.** Plus Jakarta Sans (SIL OFL 1.1) en `/opt/fonts` (`MEDIA_FONTS_DIR`); sin ella el video sale solo con
fotos y logo. Tope 6 min por trabajo. Pruebas: `tests/media-worker/reel.test.ts` y `reel-ffmpeg.test.ts`.
