#!/usr/bin/env bash
# Pruebas de carga HTTP: stack de producción LOCAL y aislado + escenarios k6.
# Guía de dimensionamiento: docs/arquitectura/ESCALA.md. Uso (desde cualquier carpeta):
#
#   scripts/carga/k6/stack.sh entorno            .env propio con secretos nuevos (.cache/carga-k6/.env)
#   scripts/carga/k6/stack.sh base               levanta SOLO la base del proyecto inmo-carga
#   scripts/carga/k6/stack.sh datos [escala]     genera la base de carga (generar.ts, defecto 0.5) y la prepara
#   scripts/carga/k6/stack.sh subir              migrate + api + ai + web + evolution-simulado
#   scripts/carga/k6/stack.sh correr <escenario> [etiqueta] [VAR=valor…]
#                                                portal | panel | whatsapp | quiebre (k6 por Docker)
#   scripts/carga/k6/stack.sh estado             contenedores, conexiones a PostgreSQL y colas
#   scripts/carga/k6/stack.sh compose <args>     docker compose del proyecto inmo-carga (p. ej. logs api)
#   scripts/carga/k6/stack.sh imagen <commit> <tag>  construye arm-api:<tag> desde un commit
#   scripts/carga/k6/stack.sh bajar              baja el stack y borra SOLO los volúmenes inmo-carga_*
#
# Nunca apunta a un servidor: todo es local (proyecto `inmo-carga`, web en 127.0.0.1:18190, base
# en 127.0.0.1:15446). Antes de cada corrida comprueba que la máquina tenga RAM libre suficiente
# (MIN_RAM_LIBRE_GB, defecto 5) y nunca corre dos a la vez (candado en .cache/carga-k6/).
# Imagen de la API (y del migrador): API_IMAGE_TAG. Antes/después de un cambio: `imagen main
# carga-antes` e `imagen HEAD carga`, y `API_IMAGE_TAG=<tag> stack.sh subir` (recrea la API).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DIR="$ROOT/scripts/carga/k6"
CACHE="$ROOT/.cache/carga-k6"
ENVF="$CACHE/.env"
# compose.yaml lee los secretos de archivos (SECRETOS.md); aquí se generan desde el .env propio.
export SECRETS_DIR="$CACHE/secretos"
PROYECTO=inmo-carga
K6_IMAGEN="${K6_IMAGEN:-grafana/k6:2.4.0}"
K6_CPUS="${K6_CPUS:-2}"
MIN_RAM_LIBRE_GB="${MIN_RAM_LIBRE_GB:-5}"
export MSYS_NO_PATHCONV=1

log() { echo "[carga-k6] $*"; }
dc() {
  [[ -d "$SECRETS_DIR" ]] || secretos
  docker compose -p "$PROYECTO" --env-file "$(ruta_docker "$ENVF")" \
    -f "$(ruta_docker "$ROOT/infra/docker/compose.yaml")" -f "$(ruta_docker "$DIR/compose.carga.yaml")" "$@"
}
envv() { grep -E "^$1=" "$ENVF" | cut -d= -f2-; }
psql_db() { dc exec -T db psql -v ON_ERROR_STOP=1 -U "$(envv POSTGRES_USER)" -d "$(envv POSTGRES_DB)" "$@"; }
# Sin pasar por compose (más rápido: el muestreo lo llama cada 5 s).
psql_rapido() { docker exec -i "${PROYECTO}-db-1" psql -U "$(envv POSTGRES_USER)" -d "$(envv POSTGRES_DB)" "$@"; }
# Ruta de Windows para montar en Docker desde Git Bash (en Linux/macOS, la misma).
ruta_docker() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

ram_libre_gb() {
  if command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -Command '[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB)' | tr -d '\r'
  else
    awk '/MemAvailable/ {print int($2/1048576)}' /proc/meminfo
  fi
}

exigir_ram() {
  local libre; libre="$(ram_libre_gb)"
  if (( libre < MIN_RAM_LIBRE_GB )); then
    log "RAM libre ${libre} GB < ${MIN_RAM_LIBRE_GB} GB: no se arranca (reintentar más tarde)"; exit 3
  fi
  log "RAM libre ${libre} GB"
}

entorno() {
  mkdir -p "$CACHE"
  if [[ -f "$ENVF" ]]; then log "ya existe $ENVF"; return; fi
  local h; h() { node -e "process.stdout.write(require('node:crypto').randomBytes(${1:-32}).toString('hex'))"; }
  cat >"$ENVF" <<EOF
# Generado por scripts/carga/k6/stack.sh (NO versionar; solo para el stack local inmo-carga).
POSTGRES_USER=carga
POSTGRES_PASSWORD=$(h 24)
POSTGRES_DB=inmobiliaria_carga
INMO_OWNER_PASSWORD=$(h 24)
APP_USER_PASSWORD=$(h 24)
APP_ADMIN_PASSWORD=$(h 24)
APP_MEDIA_PASSWORD=$(h 24)
WEB_PORT=18190
CARGA_DB_PORT=15446
IMAGE_TAG=local
API_IMAGE_TAG=local
BETTER_AUTH_SECRET=$(h 32)
APP_ENCRYPTION_KEY=$(h 32)
AI_INTERNAL_TOKEN=$(h 24)
API_SERVICE_KEY=$(h 32)
EVOLUTION_API_KEY=$(h 16)
WEBHOOK_SECRET=$(h 24)
CARGA_PASSWORD=Carga-$(h 8)-Prueba
EOF
  log "creado $ENVF"
}

# Un archivo por secreto de compose.yaml con los valores de .cache/carga-k6/.env (local, 0444: solo
# lo lee Docker; los opcionales van vacíos). Los pares clave=valor de una URL son los de la base.
secretos() {
  mkdir -p "$SECRETS_DIR"
  local db host="db:5432" nombre
  db="$(envv POSTGRES_DB)"
  w() { printf '%s' "$2" >"$SECRETS_DIR/$1"; chmod 0444 "$SECRETS_DIR/$1"; }
  w postgres_password "$(envv POSTGRES_PASSWORD)"
  w database_url "postgres://app_user:$(envv APP_USER_PASSWORD)@$host/$db"
  w database_admin_url "postgres://app_admin:$(envv APP_ADMIN_PASSWORD)@$host/$db"
  w database_media_url "postgres://app_media:$(envv APP_MEDIA_PASSWORD)@$host/$db"
  w database_owner_url "postgres://inmo_owner:$(envv INMO_OWNER_PASSWORD)@$host/$db"
  w database_superuser_url "postgres://$(envv POSTGRES_USER):$(envv POSTGRES_PASSWORD)@$host/$db"
  local redis; redis="$(envv REDIS_PASSWORD)"
  [[ -n "$redis" ]] || { redis="$(node -e "process.stdout.write(require('node:crypto').randomBytes(16).toString('hex'))")"; echo "REDIS_PASSWORD=$redis" >>"$ENVF"; }
  w redis_password "$redis"
  w redis_url "redis://:$redis@redis:6379/0"
  w better_auth_secret "$(envv BETTER_AUTH_SECRET)"
  w app_encryption_key "$(envv APP_ENCRYPTION_KEY)"
  w ai_internal_token "$(envv AI_INTERNAL_TOKEN)"
  w api_service_key "$(envv API_SERVICE_KEY)"
  w evolution_api_key "$(envv EVOLUTION_API_KEY)"
  for nombre in evolution_db_password media_url_secret meta_app_secret instagram_app_secret \
    meta_webhook_verify_token smtp_pass captcha_secret_key google_api_key searxng_secret \
    app_encryption_key_previous better_auth_secret_previous; do
    w "$nombre" ""
  done
}

base() {
  exigir_ram
  dc up -d db
  log "esperando a la base…"
  until dc exec -T db pg_isready -U "$(envv POSTGRES_USER)" >/dev/null 2>&1; do sleep 2; done
}

datos() {
  local escala="${1:-0.5}" port u p
  port="$(envv CARGA_DB_PORT)"; u="$(envv POSTGRES_USER)"; p="$(envv POSTGRES_PASSWORD)"
  local host="127.0.0.1:$port"
  log "generando la base de carga a escala $escala (scripts/carga/generar.ts)"
  (cd "$ROOT" && CARGA_DATABASE_NAME="$(envv POSTGRES_DB)" \
    DATABASE_SUPERUSER_URL="postgres://$u:$p@$host/postgres" \
    DATABASE_OWNER_URL="postgres://inmo_owner:$(envv INMO_OWNER_PASSWORD)@$host/postgres" \
    DATABASE_URL="postgres://app_user:$(envv APP_USER_PASSWORD)@$host/postgres" \
    DATABASE_ADMIN_URL="postgres://app_admin:$(envv APP_ADMIN_PASSWORD)@$host/postgres" \
    npx tsx scripts/carga/generar.ts --escala="$escala")
  preparar
}

# Contraseña para TODOS los usuarios de carga, canales de WhatsApp (Evolution simulado) y los
# archivos de las fotos en el volumen: enlaces duros a las fotos libres del seed (46, 60–250 KB),
# en rotación (ext4 admite ≤ 65 000 enlaces por archivo; casi no ocupan espacio).
preparar() {
  preparar_base
  fotos
}

preparar_base() {
  local hash secreto_hash
  hash="$(docker run --rm -e PW="$(envv CARGA_PASSWORD)" "arm-api:$(envv API_IMAGE_TAG)" \
    node -e "require('@node-rs/argon2').hash(process.env.PW.normalize('NFKC'),{algorithm:2,memoryCost:19456,timeCost:2,parallelism:1,outputLen:32}).then(h=>process.stdout.write(h))")"
  secreto_hash="$(printf '%s' "$(envv WEBHOOK_SECRET)" | sha256sum | cut -d' ' -f1)"
  psql_db -v hash="$hash" -v secreto_hash="$secreto_hash" <"$DIR/preparar.sql"
}

fotos() {
  log "enlazando las fotos del seed en las rutas de property_media"
  psql_db -At -c "select substr(url, 8) from property_media where status = 'ready' and url like '/media/%'" |
    docker run --rm -i -v "${PROYECTO}_storage:/data/storage" \
      -v "$(ruta_docker "$ROOT/apps/api/src/db/seed/assets"):/assets:ro" alpine:3.24 sh -c '
      mkdir -p /data/storage/.fotos-carga && cp /assets/*.webp /data/storage/.fotos-carga/
      cd /data/storage && set -- .fotos-carga/*.webp && total=$#
      awk -v t="$total" "{ print (NR % t) + 1, \$0 }" | while read -r i p; do
        eval "src=\${$i}"; d="${p%/*}"; [ -d "$d" ] || mkdir -p "$d"; ln -f "$src" "$p"
      done
      chown -R 1000:1000 /data/storage
      echo "[carga-k6] $(find /data/storage -name image.webp | wc -l) fotos enlazadas"'
}

subir() {
  exigir_ram
  dc up -d migrate api ai ia-con-latencia web evolution-simulado
  log "esperando a la API…"
  local i=0
  until [[ "$(docker inspect -f '{{.State.Health.Status}}' "${PROYECTO}-api-1" 2>/dev/null)" == healthy ]]; do
    sleep 3; i=$((i + 1)); (( i > 60 )) && { dc logs --tail 40 api; exit 1; }
  done
  log "listo: http://localhost:$(envv WEB_PORT)"
}

estado() {
  docker stats --no-stream --format '{{.Name}};{{.CPUPerc}};{{.MemUsage}}' | grep "^${PROYECTO}-" || true
  psql_db -At -F';' -c "select coalesce(usename,'-'), state, count(*) from pg_stat_activity where datname = current_database() group by 1, 2 order by 1, 2"
  psql_db -At -F';' -c "select name, state, count(*) from pgboss.job where state in ('created','retry','active') group by 1, 2 order by 1, 2" 2>/dev/null || true
}

# Muestreo cada 5 s mientras corre k6: CPU/RAM por contenedor, conexiones y colas (CSV).
muestrear() {
  local salida="$1"
  echo "t;contenedor;cpu;mem" >"$salida/docker-stats.csv"
  echo "t;usuario;estado;conexiones" >"$salida/pg-conexiones.csv"
  echo "t;cola;estado;trabajos" >"$salida/colas.csv"
  while [[ -f "$salida/.corriendo" ]]; do
    local t; t="$(date +%s)"
    docker stats --no-stream --format '{{.Name}};{{.CPUPerc}};{{.MemUsage}}' | grep "^${PROYECTO}-" | sed "s/^/$t;/" >>"$salida/docker-stats.csv" || true
    psql_rapido -At -F';' -c "select coalesce(usename,'-'), coalesce(state,'-'), count(*) from pg_stat_activity where datname = current_database() group by 1, 2" 2>/dev/null | sed "s/^/$t;/" >>"$salida/pg-conexiones.csv" || true
    psql_rapido -At -F';' -c "select name, state, count(*) from pgboss.job where state in ('created','retry','active') group by 1, 2" 2>/dev/null | sed "s/^/$t;/" >>"$salida/colas.csv" || true
    sleep 5
  done
}

correr() {
  local escenario="$1"; shift
  local etiqueta="${1:-$(date +%Y%m%d-%H%M%S)}"; [[ $# -gt 0 ]] && shift
  [[ -f "$DIR/escenarios/$escenario.js" ]] || { log "escenario desconocido: $escenario"; exit 2; }
  CANDADO="$CACHE/.candado"
  if ! mkdir "$CANDADO" 2>/dev/null; then log "ya hay una corrida en curso ($CANDADO)"; exit 4; fi
  trap 'rm -rf "$CANDADO"' EXIT
  exigir_ram
  local salida="$CACHE/resultados/$escenario-$etiqueta"; mkdir -p "$salida"
  touch "$salida/.corriendo"
  muestrear "$salida" & local pid_muestreo=$!
  local extra=(); for kv in "$@"; do extra+=(-e "$kv"); done
  simulado POST /reset >/dev/null || true
  psql_rapido -Atc "select pg_stat_statements_reset()" >/dev/null 2>&1 || true
  log "k6 $escenario → $salida"
  docker run --rm --name "${PROYECTO}-k6" --cpus "$K6_CPUS" -m 1g --network "${PROYECTO}_frontend" \
    -v "$(ruta_docker "$DIR"):/k6:ro" -v "$(ruta_docker "$salida"):/salida" \
    -e BASE_URL=http://web:8080 -e ORIGEN="http://localhost:$(envv WEB_PORT)" \
    -e CARGA_PASSWORD="$(envv CARGA_PASSWORD)" -e WEBHOOK_SECRET="$(envv WEBHOOK_SECRET)" \
    -e EVOLUTION_API_KEY="$(envv EVOLUTION_API_KEY)" -e SIMULADO_URL=http://evolution-simulado:8080 \
    "${extra[@]}" "$K6_IMAGEN" run --quiet \
    --system-tags 'status,name,expected_response,scenario' \
    --out csv=/salida/metricas.csv.gz \
    --summary-trend-stats 'avg,min,med,p(90),p(95),p(99),max' \
    --summary-export /salida/resumen.json "/k6/escenarios/$escenario.js" | tee "$salida/k6.txt" || true
  if [[ "$escenario" == whatsapp ]]; then
    # Se espera a que el bot conteste lo encolado (máx. 10 min) antes de leer las latencias.
    local i=0
    while (( i < 120 )); do
      local pend; pend="$(psql_db -At -c "select count(*) from pgboss.job where state in ('created','retry','active') and name like 'whatsapp%'" 2>/dev/null || echo 0)"
      [[ "$pend" == 0 ]] && break
      sleep 5; i=$((i + 1))
    done
    simulado GET /stats >"$salida/bot.json" || true
    log "bot: $(cat "$salida/bot.json")"
  fi
  rm -f "$salida/.corriendo"; wait "$pid_muestreo" || true
  # Consultas que más tiempo de base sumaron durante la corrida (pg_stat_statements).
  psql_rapido -c "select round(total_exec_time::numeric) as total_ms, calls, round(mean_exec_time::numeric, 2) as media_ms,
      round((100 * total_exec_time / sum(total_exec_time) over ())::numeric, 1) as pct, left(regexp_replace(query, '\s+', ' ', 'g'), 160) as consulta
    from pg_stat_statements where dbid = (select oid from pg_database where datname = current_database())
    order by total_exec_time desc limit 20" >"$salida/pg-top.txt" 2>&1 || true
  node "$(ruta_docker "$DIR/analizar.mjs")" "$(ruta_docker "$salida")" >"$salida/series.md" 2>/dev/null || true
  log "resultados en $salida"
}

# Petición al Evolution simulado desde dentro de su contenedor (no publica puertos).
simulado() {
  if [[ "$1" == POST ]]; then dc exec -T evolution-simulado wget -qO- --post-data='' "http://127.0.0.1:8080$2"
  else dc exec -T evolution-simulado wget -qO- "http://127.0.0.1:8080$2"; fi
}

imagen() {
  local commit="${1:?commit}" tag="${2:?tag}"
  log "construyendo arm-api:$tag desde $commit"
  # A un archivo y no por tubería: desde Git Bash en Windows el contexto no llegaba completo.
  mkdir -p "$CACHE"
  git -C "$ROOT" archive --format=tar -o "$CACHE/imagen.tar" "$commit"
  docker build -q -f infra/docker/Dockerfile.api -t "arm-api:$tag" - <"$CACHE/imagen.tar"
}

bajar() {
  dc --profile apagado down -v --remove-orphans
  log "stack $PROYECTO abajo y sus volúmenes borrados (solo ${PROYECTO}_*)"
}

cmd="${1:-}"; [[ $# -gt 0 ]] && shift
case "$cmd" in
  entorno) entorno ;;
  base) base ;;
  datos) datos "$@" ;;
  preparar) preparar ;;
  fotos) fotos ;;
  subir) subir ;;
  correr) correr "$@" ;;
  estado) estado ;;
  compose) dc "$@" ;;
  imagen) imagen "$@" ;;
  bajar) bajar ;;
  *) sed -n '2,19p' "$0"; exit 2 ;;
esac
