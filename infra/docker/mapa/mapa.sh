#!/usr/bin/env bash
# Mapa propio de Colombia. Ver docs/arquitectura/MAPA-PROPIO.md.
#
#   mapa construir   todo (teselas + photon + fuentes) una vez y termina
#   mapa teselas     solo colombia.pmtiles (Planetiler)
#   mapa photon      solo el índice de Photon (volcado semanal de GraphHopper)
#   mapa fuentes     solo los glifos Noto Sans
#   mapa programar   construcción inicial si falta algo y luego una vez por semana (servicio `mapa`)
#   mapa servir      Photon con relevo sin cortes al aparecer un índice nuevo (servicio `photon`)
#   mapa estado      resumen de datos y última ejecución
#
# Todo el trabajo pesado corre con `nice -n 19` + `ionice -c3` (solo usa CPU/disco ociosos) y
# dentro de los límites de CPU/RAM del contenedor. Cada resultado se escribe aparte y se reemplaza
# con un `rename` atómico: lo que se está sirviendo nunca queda a medias.
set -Eeuo pipefail

# Variables (las fijan los compose según el servidor): hilos y memoria de Java; recorte opcional
# solo en desarrollo. El resto son constantes.
HILOS="${MAPA_HILOS:-2}"
HEAP_TESELAS="${MAPA_HEAP_TESELAS:-2g}"
HEAP_IMPORTAR="${MAPA_HEAP_PHOTON_IMPORTAR:-1536m}"
HEAP_SERVIR="${MAPA_HEAP_PHOTON:-768m}"
# Recorte opcional (desarrollo): minLon,minLat,maxLon,maxLat.
BBOX="${MAPA_BBOX:-}"

PBF_URL="https://download.geofabrik.de/south-america/colombia-latest.osm.pbf"
DUMP_URL="https://download1.graphhopper.com/public/south-america/colombia/photon-dump-colombia-1.0-latest.jsonl.zst"
PAIS=co
IDIOMAS=es,en
# Capas de OpenMapTiles que el estilo NO dibuja (menos bytes por tesela). Quitar de la lista para
# volver a generarlas (p. ej. `poi` si el estilo añade iconos).
EXCLUIR_CAPAS="poi,housenumber,aerodrome_label,mountain_peak,aeroway"
DIA=1      # 1 = lunes (el volcado de Photon sale los lunes ~06:00 UTC)
HORA=8     # 08:00 UTC = 03:00 en Colombia
CONSERVAR=2
FUENTES_URL="https://github.com/openmaptiles/fonts/releases/download/v2.0/noto-sans.zip"
FUENTES_SHA256="d117316544b43a5dde7ee761b36e17701e9f85574e181d76a74814240fdbaf34"
FUENTES_VERSION="openmaptiles-fonts-v2.0+ofl"
# Fuentes auxiliares de Planetiler: se renuevan como mucho cada N días; si la descarga falla
# (osmdata.openstreetmap.de caído) se usa la copia anterior.
FUENTES_AUX_DIAS=30

SRC=/data/src
TILES=/data/tiles
PHOTON=/data/photon
ESTADO="$SRC/.estado"
LENTO=(nice -n 19 ionice -c3)

log() { printf '%s [mapa] %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
fallo() { log "ERROR: $*"; exit 1; }
estado() { printf '%s %s\n' "$1" "$(date -u +%FT%TZ)" >"$ESTADO.tmp" && mv -f "$ESTADO.tmp" "$ESTADO"; }

# Descarga `url` a `destino` solo si cambió (If-Modified-Since). Devuelve 0 si hay archivo nuevo,
# 1 si no cambió y falla si no hay copia utilizable.
descargar() {
  local url="$1" destino="$2" code
  mkdir -p "$(dirname "$destino")"
  local z=()
  [[ -s "$destino" ]] && z=(-z "$destino")
  if ! code=$(curl -fsSL --retry 5 --retry-delay 20 --connect-timeout 30 -R "${z[@]}" \
      -A "BizzgrowthARM-mapa/1.0" -o "$destino.part" -w '%{http_code}' "$url"); then
    rm -f "$destino.part"
    [[ -s "$destino" ]] || fallo "no se pudo descargar $url y no hay copia previa"
    log "aviso: no se pudo descargar $url; se usa la copia previa"
    return 1
  fi
  if [[ "$code" == 200 && -s "$destino.part" ]]; then
    mv -f "$destino.part" "$destino"
    log "descargado $(basename "$destino") ($(du -h "$destino" | cut -f1))"
    return 0
  fi
  rm -f "$destino.part"
  log "sin cambios: $(basename "$destino")"
  return 1
}

viejo() { [[ ! -s "$1" ]] || [[ -n "$(find "$1" -mtime +"$FUENTES_AUX_DIAS" -print -quit)" ]]; }

fuentes_aux() {
  local d="$SRC/sources"
  local -A urls=(
    [water-polygons-split-3857.zip]=https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip
    [natural_earth_vector.sqlite.zip]=https://naciscdn.org/naturalearth/packages/natural_earth_vector.sqlite.zip
    [lake_centerline.shp.zip]=https://github.com/acalcutt/osm-lakelines/releases/download/latest/lake_centerline.shp.zip
  )
  local f
  for f in "${!urls[@]}"; do
    if viejo "$d/$f"; then descargar "${urls[$f]}" "$d/$f" || true; fi
  done
}

# ------------------------------------------------------------------ teselas (Planetiler)
teselas() {
  local pbf="$SRC/colombia.osm.pbf" salida="$TILES/colombia.pmtiles"
  local nuevo="$TILES/.colombia.nuevo.pmtiles" marca="$SRC/.teselas-de"
  local cambio=0
  descargar "$PBF_URL" "$pbf" && cambio=1
  if [[ $cambio == 1 ]]; then
    # Geofabrik publica el md5 al lado: un archivo truncado no llega a Planetiler.
    if curl -fsSL --retry 3 -o "$pbf.md5" "$PBF_URL.md5"; then
      [[ "$(cut -d' ' -f1 "$pbf.md5")" == "$(md5sum "$pbf" | cut -d' ' -f1)" ]] ||
        { rm -f "$pbf"; fallo "md5 del extracto no coincide (descarga corrupta)"; }
    fi
  fi
  local firma
  firma="$(stat -c '%s-%Y' "$pbf")|$BBOX|$IDIOMAS|$EXCLUIR_CAPAS"
  if [[ -s "$salida" && "$(cat "$marca" 2>/dev/null)" == "$firma" ]]; then
    log "teselas al día"
    return 0
  fi
  fuentes_aux
  mkdir -p "$SRC/tmp" "$TILES"
  local extra=()
  [[ -n "$BBOX" ]] && extra+=("--bounds=$BBOX")
  log "generando teselas (hilos=$HILOS, heap=$HEAP_TESELAS${BBOX:+, bbox=$BBOX})"
  local t0=$SECONDS
  "${LENTO[@]}" java "-Xmx$HEAP_TESELAS" -cp @/app/jib-classpath-file com.onthegomap.planetiler.Main \
    --osm-path="$pbf" \
    --water-polygons-path="$SRC/sources/water-polygons-split-3857.zip" \
    --natural-earth-path="$SRC/sources/natural_earth_vector.sqlite.zip" \
    --lake-centerlines-path="$SRC/sources/lake_centerline.shp.zip" \
    --tmpdir="$SRC/tmp" --output="$nuevo" --force \
    --threads="$HILOS" --languages="$IDIOMAS" --transliterate=false \
    --exclude-layers="$EXCLUIR_CAPAS" "${extra[@]}"
  rm -rf "$SRC/tmp"
  # Defensa: un archivo mucho más chico que el anterior indica datos rotos; no se publica.
  if [[ -s "$salida" ]]; then
    local antes despues
    antes=$(stat -c %s "$salida")
    despues=$(stat -c %s "$nuevo")
    if ((despues * 2 < antes)); then
      rm -f "$nuevo"
      fallo "teselas nuevas sospechosas ($despues bytes frente a $antes); se conserva la versión actual"
    fi
  fi
  mv -f "$nuevo" "$salida"
  echo "$firma" >"$marca"
  log "teselas listas en $((SECONDS - t0)) s: $(du -h "$salida" | cut -f1)"
}

# ------------------------------------------------------------------ glifos (Noto Sans, OFL 1.1)
fuentes() {
  local dest="$TILES/fonts"
  if [[ "$(cat "$dest/.version" 2>/dev/null)" == "$FUENTES_VERSION" ]]; then
    log "fuentes al día"
    return 0
  fi
  local zip="$SRC/noto-sans.zip" tmp="$TILES/.fonts.nuevo"
  [[ -s "$zip" ]] || descargar "$FUENTES_URL" "$zip" || true
  echo "$FUENTES_SHA256  $zip" | sha256sum -c - >/dev/null || { rm -f "$zip"; fallo "sha256 de los glifos no coincide"; }
  rm -rf "$tmp" && mkdir -p "$tmp"
  unzip -q "$zip" 'Noto Sans Regular/*' 'Noto Sans Bold/*' 'Noto Sans Italic/*' -d "$tmp"
  # Precomprimidas: Caddy las entrega con Content-Encoding gzip (≈ 45 % del tamaño).
  find "$tmp" -name '*.pbf' -exec gzip -9 -k {} +
  cp /usr/local/share/mapa/OFL.txt "$tmp/OFL.txt"
  echo "$FUENTES_VERSION" >"$tmp/.version"
  rm -rf "$dest.viejo"
  [[ -d "$dest" ]] && mv "$dest" "$dest.viejo"
  mv "$tmp" "$dest"
  rm -rf "$dest.viejo"
  log "fuentes listas: $(du -sh "$dest" | cut -f1)"
}

# ------------------------------------------------------------------ índice de Photon
photon() {
  local dump="$SRC/photon-dump.jsonl.zst" cambio=0
  descargar "$DUMP_URL" "$dump" && cambio=1
  if [[ $cambio == 0 && -L "$PHOTON/candidato" && "$(cat "$SRC/.photon-de" 2>/dev/null)" == "$BBOX" ]]; then
    log "índice de Photon al día"
    return 0
  fi
  local sello dir
  sello=$(date -u +%Y%m%d%H%M%S)
  dir="$PHOTON/builds/$sello"
  mkdir -p "$dir"
  log "importando Photon en builds/$sello (heap=$HEAP_IMPORTAR${BBOX:+, bbox=$BBOX})"
  local t0=$SECONDS filtro=(cat)
  if [[ -n "$BBOX" ]]; then
    IFS=, read -r x0 y0 x1 y1 <<<"$BBOX"
    # shellcheck disable=SC2016 # variables de jq, no del shell
    filtro=(jq -c --argjson x0 "$x0" --argjson y0 "$y0" --argjson x1 "$x1" --argjson y1 "$y1"
      'select(.type != "Place" or (.content[0].centroid as [$x, $y]
        | $x >= $x0 and $x <= $x1 and $y >= $y0 and $y <= $y1))')
  fi
  if ! zstd -dc "$dump" | "${filtro[@]}" | "${LENTO[@]}" java "-Xmx$HEAP_IMPORTAR" -jar /opt/photon.jar \
      import -import-file - -data-dir "$dir" -languages "$IDIOMAS" -country-codes "$PAIS" \
      -extra-tags station; then
    rm -rf "$dir"
    fallo "la importación de Photon falló"
  fi
  # Candidato nuevo: el servicio `photon` lo arranca en paralelo y solo cambia cuando responde.
  ln -sfn "builds/$sello" "$PHOTON/.candidato.nuevo"
  mv -Tf "$PHOTON/.candidato.nuevo" "$PHOTON/candidato"
  echo "$BBOX" >"$SRC/.photon-de"
  log "Photon importado en $((SECONDS - t0)) s: $(du -sh "$dir" | cut -f1)"
  limpiar_photon
}

# Conserva los N índices más recientes y SIEMPRE el actual y el candidato.
limpiar_photon() {
  local actual candidato b
  actual=$(readlink "$PHOTON/actual" 2>/dev/null || true)
  candidato=$(readlink "$PHOTON/candidato" 2>/dev/null || true)
  local i=0
  while read -r b; do
    i=$((i + 1))
    [[ $i -le $CONSERVAR || "builds/$b" == "$actual" || "builds/$b" == "$candidato" ]] && continue
    log "borrando índice viejo builds/$b"
    rm -rf "${PHOTON:?}/builds/$b"
  done < <(ls -1 "$PHOTON/builds" 2>/dev/null | sort -r)
}

construir() {
  estado construyendo
  local ok=1
  # Cada paso en un subshell: si uno falla (`fallo` sale), los demás se intentan igual.
  (fuentes) || ok=0
  (teselas) || ok=0
  (photon) || ok=0
  if [[ $ok == 1 ]]; then estado ok; else estado fallo; return 1; fi
}

# Segundos hasta el próximo día/hora programados (UTC).
hasta_proxima() {
  local ahora objetivo d
  ahora=$(date -u +%s)
  for d in 0 1 2 3 4 5 6 7; do
    objetivo=$(date -u -d "$(date -u -d "+$d day" +%F) $HORA:00:00" +%s)
    if ((objetivo > ahora)) && [[ "$(date -u -d "@$objetivo" +%u)" == "$DIA" ]]; then
      echo $((objetivo - ahora))
      return
    fi
  done
  echo 604800
}

programar() {
  mkdir -p "$SRC" "$TILES" "$PHOTON"
  if [[ ! -s "$TILES/colombia.pmtiles" || ! -L "$PHOTON/candidato" || ! -f "$TILES/fonts/.version" ]]; then
    log "faltan datos: construcción inicial (prioridad baja)"
    construir || log "la construcción inicial falló; se reintenta en 6 h"
  fi
  while true; do
    local espera
    if [[ "$(cut -d' ' -f1 "$ESTADO" 2>/dev/null)" == fallo ]]; then espera=21600; else espera=$(hasta_proxima); fi
    log "próxima actualización en $((espera / 3600)) h"
    sleep "$espera"
    construir || log "la actualización falló; los datos anteriores siguen en servicio"
  done
}

# ------------------------------------------------------------------ servicio Photon
# socat escucha en 2322 y reenvía cada conexión al proceso vigente (puerto en $PUERTO_ACTIVO).
# Al aparecer un candidato nuevo se arranca otro proceso en el puerto alterno; cuando responde
# /status se cambia el puerto activo y se detiene el anterior. Si no responde, se descarta.
PUERTO_ACTIVO=/tmp/photon-puerto
PID_ACTUAL=""
PUERTO_ACTUAL=""

esperar_photon() { # $1 = puerto, $2 = pid
  local i
  for i in $(seq 1 180); do
    kill -0 "$2" 2>/dev/null || return 1
    curl -fsS -m 2 "http://127.0.0.1:$1/status" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

relevar() { # $1 = carpeta candidata
  local puerto=2330 pid
  [[ "$PUERTO_ACTUAL" == 2330 ]] && puerto=2331
  log "arrancando Photon con $1 en :$puerto"
  java "-Xmx$HEAP_SERVIR" -jar /opt/photon.jar serve -data-dir "$PHOTON/$1" \
    -listen-ip 127.0.0.1 -listen-port "$puerto" -default-language es -max-reverse-results 50 >&2 &
  pid=$!
  if ! esperar_photon "$puerto" "$pid"; then
    log "ERROR: Photon con $1 no respondió; se descarta y sigue el actual"
    kill "$pid" 2>/dev/null || true
    touch "$PHOTON/$1/.rechazado"
    return 1
  fi
  echo "$puerto" >"$PUERTO_ACTIVO.tmp" && mv -f "$PUERTO_ACTIVO.tmp" "$PUERTO_ACTIVO"
  ln -sfn "$1" "$PHOTON/.actual.nuevo" && mv -Tf "$PHOTON/.actual.nuevo" "$PHOTON/actual"
  if [[ -n "$PID_ACTUAL" ]]; then
    # Margen para que terminen las peticiones en curso del proceso anterior.
    (sleep 10 && kill "$PID_ACTUAL" 2>/dev/null) &
  fi
  PID_ACTUAL=$pid
  PUERTO_ACTUAL=$puerto
  log "Photon sirviendo $1 en :$puerto"
}

servir() {
  mkdir -p "$PHOTON"
  # Cada conexión lanza `mapa reenviar`, que lee el puerto vigente en ese momento.
  socat TCP-LISTEN:2322,fork,reuseaddr,backlog=128 EXEC:'/usr/local/bin/mapa reenviar' &
  local socat_pid=$!
  trap 'kill $socat_pid $PID_ACTUAL 2>/dev/null; exit 0' TERM INT
  while true; do
    kill -0 "$socat_pid" 2>/dev/null || fallo "socat terminó"
    local candidato actual
    candidato=$(readlink "$PHOTON/candidato" 2>/dev/null || true)
    actual=$(readlink "$PHOTON/actual" 2>/dev/null || true)
    if [[ -z "$PID_ACTUAL" ]]; then
      # Arranque: primero lo que ya estaba en servicio; si no, el candidato.
      if [[ -n "$actual" && -d "$PHOTON/$actual" ]]; then
        relevar "$actual" || true
      elif [[ -n "$candidato" && ! -e "$PHOTON/$candidato/.rechazado" ]]; then
        relevar "$candidato" || true
      else
        log "esperando el primer índice (lo construye el servicio mapa)"
      fi
    elif ! kill -0 "$PID_ACTUAL" 2>/dev/null; then
      log "Photon terminó inesperadamente; se reinicia"
      PID_ACTUAL=""
      PUERTO_ACTUAL=""
      continue
    elif [[ -n "$candidato" && "$candidato" != "$actual" && ! -e "$PHOTON/$candidato/.rechazado" ]]; then
      relevar "$candidato" || true
    fi
    sleep 30 &
    wait $! || true
  done
}

mostrar_estado() {
  echo "estado: $(cat "$ESTADO" 2>/dev/null || echo 'sin ejecuciones')"
  ls -la "$TILES" 2>/dev/null || true
  echo "photon actual: $(readlink "$PHOTON/actual" 2>/dev/null || echo -)"
  echo "photon candidato: $(readlink "$PHOTON/candidato" 2>/dev/null || echo -)"
  du -sh "$SRC" "$TILES" "$PHOTON" 2>/dev/null || true
}

case "${1:-programar}" in
  construir) construir ;;
  teselas) teselas ;;
  photon) photon ;;
  fuentes) fuentes ;;
  programar) programar ;;
  servir) servir ;;
  reenviar) exec socat STDIO "TCP:127.0.0.1:$(cat "$PUERTO_ACTIVO" 2>/dev/null || echo 2330)" ;;
  estado) mostrar_estado ;;
  salud) [[ "$(cut -d' ' -f1 "$ESTADO" 2>/dev/null)" != fallo ]] ;;
  *) fallo "orden desconocida: $1 (construir|teselas|photon|fuentes|programar|servir|estado)" ;;
esac
