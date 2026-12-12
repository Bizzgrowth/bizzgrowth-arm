# Mapa propio de Colombia

> **En corto:** teselas, búsqueda de direcciones y lugares cercanos de Colombia servidos desde el propio servidor (servicios `mapa`, `teselas` y `photon`).
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

Objetivo: un mapa de Colombia que cargue al instante, con buen GPS («Usar mi ubicación») y lugares cercanos rápidos, sin
depender de servicios públicos lentos (OpenFreeMap, Photon, Nominatim y Overpass públicos). Todo vive en la red interna del
proyecto. Licencias y créditos: `infra/docker/mapa/CREDITOS.md`. Endpoints de la API: `INTEGRACIONES.md` §13.

## Arquitectura

```
Navegador ──https──> proxy inverso ──> web (Caddy)
                                   ├─ /tiles/v/*      ──> teselas (go-pmtiles) ──lee──> mapa_teselas/colombia.pmtiles
                                   ├─ /tiles/fonts/*  ──> archivos (mapa_teselas/fonts, .pbf.gz)
                                   └─ /api/*          ──> api ──> photon (búsqueda, dirección, cercanos)
                                                               └─> geo_cache (PostgreSQL)
mapa (generador, una vez por semana) ──escribe──> mapa_teselas, mapa_photon (rename atómico)
                                     <──descarga── Geofabrik, GraphHopper, osmdata, Natural Earth, GitHub
```

- **`mapa`** (`Dockerfile.mapa`: Planetiler + Photon con sha256): `programar` hace la construcción inicial si faltan datos y luego, cada lunes 08:00 UTC, descarga lo nuevo y regenera teselas e índice (`nice`/`ionice`). Red `internal`, sin puertos (sale a internet para descargar).
- **`photon`** (misma imagen): `servir` el índice con `socat` en :2322; al aparecer un índice nuevo arranca otro proceso y cambia cuando responde `/status` (si no, lo descarta).
- **`teselas`** (`protomaps/go-pmtiles`, solo lectura): sirve cada tesela de `colombia.pmtiles` como GET normal (`/colombia/{z}/{x}/{y}.mvt`) con ETag; 204 = sin datos.
- **`web`** (Caddy): bloque `/tiles/*` (teselas por proxy, glifos precomprimidos, el resto 404).
- Volúmenes: `mapa_src` (descargas y temporales), `mapa_teselas` (`colombia.pmtiles` y `fonts/`), `mapa_photon` (`builds/<fecha>/photon_data` con enlaces `actual` y `candidato`). Total ~3 GB estable, ~5–6 GB de pico al actualizar. Límites de CPU/RAM: ver `compose.yaml`.

### Archivos
`infra/docker/{Dockerfile.mapa,mapa/mapa.sh}` (órdenes y constantes: `PBF_URL`, `PAIS`, `IDIOMAS`, `EXCLUIR_CAPAS`, `DIA`, `HORA`, `CONSERVAR`), `compose.yaml` (servicios, volúmenes, variables GEO), `compose.dev.yaml` (perfil `mapa`), `Caddyfile` (`/tiles/*`), `Dockerfile.web` (`ARG VITE_MAP_*`). API: `apps/api/src/modules/geo/` y el analizador `packages/contracts/src/colombian-address*.ts`. Web: `apps/web/src/features/maps/` y `vite.config.ts` (proxy `/tiles`).

## Decisiones

1. **Teselas con Planetiler + esquema OpenMapTiles**, consumidas por el estilo propio (`map-style.ts`): Colombia completa, z0–z14, solo nombres `es,en` y sin las capas que el estilo no dibuja.
2. **Entrega tesela a tesela (go-pmtiles), no Range:** permite caché del navegador, ETag (304 tras la actualización semanal) y CDN, no publica el archivo y el cliente no carga la librería `pmtiles`.
3. **Glifos propios:** Noto Sans Regular/Bold/Italic (OFL 1.1), precomprimidos; sin sprite.
4. **Fuera de Colombia:** el archivo cubre el rectángulo del extracto (incluye San Andrés); la navegación se limita a ese rectángulo + 3° y zoom mínimo 4 (`navigationBounds`). Con un servidor externo no hay límites.
5. **Búsqueda y dirección: Photon propio** (volcado semanal de GraphHopper, compatible con Photon 1.3.0), también en el reverse: se piden 5 candidatos y se prefiere "calle número" → la vía más cercana → el primero.
6. **Lugares cercanos: Photon propio, sin Overpass:** `/reverse` con `osm_tag` y `radius`, un grupo por categoría, 7 consultas en paralelo. `GEO_NEARBY_PROVIDER=overpass` sigue disponible.
7. **Sin espaciado para instancias internas:** el "1 req/s" (`GEO_MIN_INTERVAL_MS`) es para servicios públicos; una instancia es interna si su host no tiene punto, es localhost o IPv4 privada. Con el Photon PÚBLICO la API nunca lo usa para cercanos.
8. La API reintenta una vez si la conexión keep-alive a Photon se corta (no en timeouts ni 5xx).
9. **Rendimiento:** la precarga en reposo (`prefetchMap`) baja código, worker y glifos (no con ahorro de datos, 2G ni sin WebGL).
10. **"Usar mi ubicación":** `watchPosition` de alta precisión hasta 10 s con la mejor lectura (termina bajo 30 m), respaldo de baja precisión, aviso inmediato si el permiso está denegado y zoom según la precisión.
11. **Buscador:** espera 250 ms y límite por inmobiliaria de 240/min (60/min con proveedores públicos). Se restringe al municipio (`bbox`) y entiende «Calle 7 #3A-2 a 3A-104»: ubica la esquina de las dos vías y la desplaza por la placa (`INTEGRACIONES.md` §13).

## Variables

| Variable | Dónde | Producción | Alternativa pública |
|---|---|---|---|
| `GEO_SEARCH_PROVIDER` / `GEO_PHOTON_URL` | api (compose) | `photon` / `http://photon:2322` | `photon` / `https://photon.komoot.io` |
| `GEO_REVERSE_PROVIDER` | api (compose) | `photon` | `nominatim` |
| `GEO_NEARBY_PROVIDER` | api (compose / `.env`) | `photon` | `overpass` |
| `GEO_TIMEOUT_MS`, `GEO_RATE_LIMIT_PER_MINUTE` | `apps/api/src/config/constants.ts` | `3000`, `240` | `6000`, `60` |
| `MAPA_HILOS`, `MAPA_HEAP_TESELAS`, `MAPA_HEAP_PHOTON_IMPORTAR`, `MAPA_HEAP_PHOTON` | compose | 2, 2g, 1536m, 1g (pocos núcleos: 1 hilo) | — |
| `MAPA_BBOX` | solo desarrollo | vacío | — |
| `VITE_MAP_TILES_URL`, `VITE_MAP_GLYPHS_URL` | `apps/web/.env` (desarrollo) o `--build-arg` | vacías (propias) | OpenFreeMap |
| `CSP_CONNECT_SRC_EXTRA` | web (compose) | vacía | `https://tiles.openfreemap.org` |

## Despliegue en tu servidor

Si el volumen del mapa se pierde (o en un servidor nuevo) hay que repetir la construcción inicial (~30–45 min con 2 hilos).

```bash
C="docker compose -f infra/docker/compose.yaml"
$C build mapa
$C run --rm mapa construir        # construcción INICIAL (prioridad baja)
$C run --rm mapa estado           # colombia.pmtiles, fonts, photon candidato
$C up -d teselas photon           # healthy (photon tarda ~1 min en abrir el índice)
$C up -d --build api web
# Verificación: /tiles/v/colombia/14/4752/7908.mvt y /tiles/fonts/Noto%20Sans%20Regular/0-255.pbf → 200;
# /tiles/colombia.pmtiles → 404 (el archivo no se publica).
$C up -d mapa                     # actualización semanal automática (lunes 08:00 UTC)
```

## Volver a proveedores públicos

```bash
# API: en compose.yaml (servicio api) GEO_PHOTON_URL=https://photon.komoot.io, GEO_REVERSE_PROVIDER=nominatim,
# GEO_NEARBY_PROVIDER=overpass; y en constants.ts GEO_TIMEOUT_MS 6000, GEO_RATE_LIMIT_PER_MINUTE 60.
$C up -d --build api
# Teselas → OpenFreeMap. En infra/docker/.env: CSP_CONNECT_SRC_EXTRA=https://tiles.openfreemap.org
$C build --build-arg VITE_MAP_TILES_URL=https://tiles.openfreemap.org/planet \
  --build-arg 'VITE_MAP_GLYPHS_URL=https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf' web
$C up -d web
$C stop mapa photon teselas       # los datos quedan en los volúmenes
```

## Desarrollo local

```bash
# Perfil `mapa` (no arranca por defecto). Recorte del Valle de Aburrá:
MAPA_BBOX=-75.72,6.05,-75.40,6.45 docker compose -f infra/docker/compose.dev.yaml --profile mapa up -d --build
# Para que la API use el Photon local, en apps/api/.env: GEO_PHOTON_URL=http://photon:2322 GEO_REVERSE_PROVIDER=photon GEO_NEARBY_PROVIDER=photon
```

Vite envía `/tiles` al servicio `tiles`. Sin teselas locales el mapa sale vacío (502): para desarrollar sin construirlas, en `apps/web/.env` usa `VITE_MAP_TILES_URL` y `VITE_MAP_GLYPHS_URL` de OpenFreeMap (arriba).

## Riesgos y límites
- `osmdata.openstreetmap.de` puede estar caído: sin él no hay polígonos de océano; la construcción inicial falla con mensaje claro y reintenta a las 6 h; luego reutiliza la copia descargada (se renueva cada 30 días).
- Un cambio en OSM tarda hasta 7 días en verse (`DIA` en `mapa.sh`). Sin teselas construidas el mapa muestra solo el fondo: construye los datos ANTES de actualizar la web.
