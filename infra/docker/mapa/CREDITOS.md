# Créditos y licencias del mapa propio

Verificados uno por uno (licencia del repositorio o de la fuente oficial). Ningún
dato de mapa se versiona: todo se descarga y genera en los volúmenes `mapa_*` (ver
`docs/arquitectura/MAPA-PROPIO.md`). En el repositorio solo está el texto de la licencia OFL.

## Datos

| Dato | Origen | Licencia | Obligación y cómo se cumple |
| --- | --- | --- | --- |
| Extracto de Colombia (`colombia-latest.osm.pbf`) | Geofabrik, de OpenStreetMap | ODbL 1.0 | Atribución "© OpenStreetMap" visible en el mapa (control de créditos de MapLibre, enlace a openstreetmap.org/copyright) y en el pie del buscador ("Resultados © colaboradores de OpenStreetMap"). Las teselas son una *Produced Work*; el índice de Photon es una base derivada de uso interno. Cláusula 4.6 (uso público): el método para regenerar ambas desde los datos públicos está en este repositorio (`infra/docker/mapa/mapa.sh`) |
| Volcado de Photon (`photon-dump-colombia-1.0-latest.jsonl.zst`) | GraphHopper (export de Nominatim/OSM) | ODbL 1.0 (datos OSM) | Igual que arriba |
| Polígonos de agua (`water-polygons-split-3857.zip`) | osmdata.openstreetmap.de, de OSM | ODbL 1.0 | Igual que arriba |
| Natural Earth (`natural_earth_vector.sqlite.zip`) | naturalearthdata.com | Dominio público | Ninguna |
| Ejes de lagos (`lake_centerline.shp.zip`) | github.com/acalcutt/osm-lakelines (de OSM) | MIT (código) / ODbL (datos OSM) | Cubierto por la atribución de OSM |

## Esquema, fuentes y software

| Pieza | Origen | Licencia | Obligación y cómo se cumple |
| --- | --- | --- | --- |
| Esquema de teselas OpenMapTiles (diseño) | openmaptiles.org | CC-BY 4.0 (diseño) / BSD-3-Clause (código) | Crédito visible "© OpenMapTiles" con enlace a openmaptiles.org en la esquina del mapa (`mapAttribution()` en `apps/web/src/features/maps/map-style.ts`) |
| Glifos Noto Sans Regular/Bold/Italic (`noto-sans.zip` de openmaptiles/fonts v2.0, sha256 `d1173165…baf34`) | Google Noto, compilados a PBF por OpenMapTiles | SIL Open Font License 1.1 | La licencia viaja con los glifos: `infra/docker/mapa/OFL-Noto-Sans.txt` → publicada en `/tiles/fonts/OFL.txt`. No se venden ni se renombran |
| Sprites / iconos | — | — | No hay: el estilo no usa iconos (los lugares cercanos son círculos de color) |
| Planetiler 0.10.2 (imagen `ghcr.io/onthegomap/planetiler`) | onthegomap/planetiler | Apache-2.0 | Uso como herramienta de construcción |
| Perfil OpenMapTiles de Planetiler | openmaptiles/planetiler-openmaptiles | BSD-3-Clause (código) + CC-BY 4.0 (esquema) | Ver fila del esquema |
| Photon 1.3.0 (`photon-1.3.0.jar`, sha256 `a89707c0…f571a5`) | komoot/photon | Apache-2.0 | Uso como servicio interno |
| go-pmtiles v1.31.2 (imagen `protomaps/go-pmtiles`) | protomaps/go-pmtiles | BSD-3-Clause | Uso como servicio interno |
| MapLibre GL JS 6 | maplibre/maplibre-gl-js | BSD-3-Clause | Ya en `apps/web` |
