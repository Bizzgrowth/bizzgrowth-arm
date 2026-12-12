#!/usr/bin/env bash
# Pasa los secretos de infraestructura de los .env a secretos de Docker.
# Procedimiento completo, rotación y límites: docs/seguridad/SECRETOS.md. NUNCA imprime valores.
#
#   scripts/secretos-a-docker.sh                migra: respalda los .env, crea secrets/<nombre> y
#                                               comenta en los .env las líneas migradas
#   scripts/secretos-a-docker.sh --simular      dice qué haría, sin escribir nada
#   scripts/secretos-a-docker.sh --verificar    qué falta o sobra (archivos, permisos, líneas que
#                                               siguen activas en los .env) y, con Docker, si algún
#                                               valor aparece en `docker inspect` de los contenedores
#   scripts/secretos-a-docker.sh --revertir     devuelve los .env del último respaldo (los archivos
#                                               de secrets/ NO se borran)
#   scripts/secretos-a-docker.sh --purgar-env   borra de los .env las líneas comentadas por la
#                                               migración (solo cuando ya no se quiere volver atrás)
#
# Es idempotente: una línea activa del .env manda sobre el archivo; sin líneas activas el archivo
# existente se conserva (segunda corrida = sin cambios y sin respaldo nuevo).
#
# Variables (todas opcionales):
#   RAIZ=<dir>             carpeta del despliegue con infra/docker/.env, apps/api/.env y apps/ai/.env
#                          (por defecto, la carpeta del repositorio de este script)
#   SECRETS_DIR=<dir>      carpeta de los secretos (por defecto $RAIZ/secrets: la que lee compose.yaml)
#   SECRETS_GID=<gid>      grupo de los archivos (por defecto 10100): el mismo SECRETS_GID de
#                          compose.yaml, al que se suman con `group_add` los servicios que los leen
#   SECRETOS_DUENO=<uid>   dueño de los archivos (por defecto root; si no eres root se usa sudo)
#   PROYECTO=<nombre>      proyecto de Compose para --verificar (por defecto inmobiliaria)
set -euo pipefail
umask 077

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RAIZ="${RAIZ:-$AQUI}"
SECRETS_DIR="${SECRETS_DIR:-$RAIZ/secrets}"
SECRETS_GID="${SECRETS_GID:-10100}"
DUENO="${SECRETOS_DUENO:-root}"
PROYECTO="${PROYECTO:-inmobiliaria}"
INFRA="$RAIZ/infra/docker/.env"
API="$RAIZ/apps/api/.env"
AI="$RAIZ/apps/ai/.env"
RESPALDOS="$SECRETS_DIR/.respaldos-env"
MARCA='# [migrado a secrets/] '

MODO=migrar
SIMULAR=0
for a in "$@"; do
  case "$a" in
    --simular) SIMULAR=1 ;;
    --verificar) MODO=verificar ;;
    --revertir) MODO=revertir ;;
    --purgar-env) MODO=purgar ;;
    -h | --help) sed -n '2,29p' "$0"; exit 0 ;;
    *) echo "Argumento desconocido: $a" >&2; exit 2 ;;
  esac
done

log() { printf '[secretos] %s\n' "$*"; }
fallo() { printf '[secretos] ERROR: %s\n' "$*" >&2; exit 1; }

# Escribir con dueño root exige root: se reejecuta con sudo (solo para escribir/leer secretos).
if [ "$DUENO" = root ] && [ "$(id -u)" != 0 ] && [ "$SIMULAR" = 0 ]; then
  log "se necesita root para dejar los archivos con dueño root: reejecutando con sudo"
  exec sudo -E "$0" "$@"
fi

# Nombre del secreto → obligatorio (1) u opcional (0; vacío = "no configurado").
NOMBRES=(
  postgres_password:1 database_url:1 database_admin_url:1 database_media_url:1
  database_owner_url:1 database_superuser_url:1 redis_password:1 redis_url:1
  better_auth_secret:1 app_encryption_key:1 ai_internal_token:1
  app_encryption_key_previous:0 better_auth_secret_previous:0 api_service_key:0
  media_url_secret:0 meta_app_secret:0 instagram_app_secret:0 meta_webhook_verify_token:0
  smtp_pass:0 captcha_secret_key:0 google_api_key:0 evolution_api_key:0 evolution_db_password:0
  searxng_secret:0
  respaldo_ext_access_key_id:0 respaldo_ext_secret_access_key:0 respaldo_ext_crypt_password:0
  respaldo_ext_crypt_salt:0
)
# Líneas de cada .env que se comentan al migrar (todas pasan a ser archivos de secrets/).
CLAVES_INFRA=(POSTGRES_PASSWORD INMO_OWNER_PASSWORD APP_USER_PASSWORD APP_ADMIN_PASSWORD
  APP_MEDIA_PASSWORD REDIS_PASSWORD EVOLUTION_API_KEY EVOLUTION_DB_PASSWORD SEARXNG_SECRET)
CLAVES_API=(DATABASE_URL DATABASE_ADMIN_URL DATABASE_MEDIA_URL DATABASE_OWNER_URL
  DATABASE_SUPERUSER_URL REDIS_URL BETTER_AUTH_SECRET BETTER_AUTH_SECRET_PREVIOUS APP_ENCRYPTION_KEY
  APP_ENCRYPTION_KEY_PREVIOUS AI_INTERNAL_TOKEN API_SERVICE_KEY MEDIA_URL_SECRET META_APP_SECRET
  INSTAGRAM_APP_SECRET META_WEBHOOK_VERIFY_TOKEN SMTP_PASS CAPTCHA_SECRET_KEY GOOGLE_API_KEY
  EVOLUTION_API_KEY)
CLAVES_AI=(AI_INTERNAL_TOKEN API_SERVICE_KEY GOOGLE_API_KEY)
# Secretos que NO tienen soporte `_FILE` en compose todavía: si siguen en un .env, --verificar lo avisa.
PENDIENTES=(STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET TWILIO_AUTH_TOKEN S3_ACCESS_KEY_ID
  S3_SECRET_ACCESS_KEY WASI_TOKEN NOTION_TOKEN OPENAI_API_KEY DEEPSEEK_API_KEY ANTHROPIC_API_KEY)

# Valor de la línea ACTIVA (la última) de KEY en un .env, sin comillas envolventes. Vacío si no hay.
g() {
  [ -f "$1" ] || return 0
  local v
  v="$({ grep -E "^[[:space:]]*$2=" "$1" || true; } | tail -n1 | sed -E "s/^[[:space:]]*$2=//")"
  v="${v%$'\r'}"
  case "$v" in
    \"*\") v="${v#\"}"; v="${v%\"}" ;;
    \'*\') v="${v#\'}"; v="${v%\'}" ;;
  esac
  printf '%s' "$v"
}
primero() { local v; for v in "$@"; do if [ -n "$v" ]; then printf '%s' "$v"; return 0; fi; done; }
url_bd() { # rol clave-de-contraseña
  local p; p="$(g "$INFRA" "$2")"
  [ -n "$p" ] || return 0
  printf 'postgres://%s:%s@db:5432/%s' "$1" "$p" "$(g "$INFRA" POSTGRES_DB)"
}

# Valor que corresponde a cada secreto según los .env actuales (vacío = sin línea activa).
valor_de() {
  case "$1" in
    postgres_password) g "$INFRA" POSTGRES_PASSWORD ;;
    database_url) url_bd app_user APP_USER_PASSWORD ;;
    database_admin_url) url_bd app_admin APP_ADMIN_PASSWORD ;;
    database_media_url) url_bd app_media APP_MEDIA_PASSWORD ;;
    database_owner_url) url_bd inmo_owner INMO_OWNER_PASSWORD ;;
    database_superuser_url) url_bd "$(g "$INFRA" POSTGRES_USER)" POSTGRES_PASSWORD ;;
    redis_password) g "$INFRA" REDIS_PASSWORD ;;
    redis_url)
      local p; p="$(g "$INFRA" REDIS_PASSWORD)"
      [ -z "$p" ] || printf 'redis://:%s@redis:6379/0' "$p" ;;
    better_auth_secret) g "$API" BETTER_AUTH_SECRET ;;
    better_auth_secret_previous) g "$API" BETTER_AUTH_SECRET_PREVIOUS ;;
    app_encryption_key) g "$API" APP_ENCRYPTION_KEY ;;
    app_encryption_key_previous) g "$API" APP_ENCRYPTION_KEY_PREVIOUS ;;
    ai_internal_token) primero "$(g "$API" AI_INTERNAL_TOKEN)" "$(g "$AI" AI_INTERNAL_TOKEN)" ;;
    api_service_key) primero "$(g "$API" API_SERVICE_KEY)" "$(g "$AI" API_SERVICE_KEY)" ;;
    google_api_key) primero "$(g "$API" GOOGLE_API_KEY)" "$(g "$AI" GOOGLE_API_KEY)" ;;
    evolution_api_key) primero "$(g "$INFRA" EVOLUTION_API_KEY)" "$(g "$API" EVOLUTION_API_KEY)" ;;
    evolution_db_password) g "$INFRA" EVOLUTION_DB_PASSWORD ;;
    # clave del buscador propio del copiloto (vacía = el buscador queda en espera).
    searxng_secret) g "$INFRA" SEARXNG_SECRET ;;
    media_url_secret) g "$API" MEDIA_URL_SECRET ;;
    meta_app_secret) g "$API" META_APP_SECRET ;;
    instagram_app_secret) g "$API" INSTAGRAM_APP_SECRET ;;
    meta_webhook_verify_token) g "$API" META_WEBHOOK_VERIFY_TOKEN ;;
    smtp_pass) g "$API" SMTP_PASS ;;
    captcha_secret_key) g "$API" CAPTCHA_SECRET_KEY ;;
    # no vienen de ningún .env (se escriben a mano en secrets/): archivo vacío = sin configurar.
    respaldo_ext_*) : ;;
    *) fallo "secreto sin definición: $1" ;;
  esac
}

contenido() { # contenido actual del archivo del secreto (vacío si no existe)
  [ -f "$SECRETS_DIR/$1" ] && cat "$SECRETS_DIR/$1" || true
}

ajustar_permisos() { # carpeta 0700 del dueño; archivos 0440 dueño:grupo
  chown "$DUENO:0" "$SECRETS_DIR" 2>/dev/null || chown "$DUENO" "$SECRETS_DIR"
  chmod 0700 "$SECRETS_DIR"
  local f
  for f in "$SECRETS_DIR"/*; do
    [ -f "$f" ] || continue
    chown "$DUENO:$SECRETS_GID" "$f"
    chmod 0440 "$f"
  done
}

comentar_lineas() { # archivo clave… : deja comentadas las líneas activas de esas claves
  local archivo="$1"; shift
  [ -f "$archivo" ] || return 0
  local k tmp; tmp="$(mktemp)"
  cp "$archivo" "$tmp"
  for k in "$@"; do
    sed -i -E "s/^([[:space:]]*${k}=.*)$/${MARCA//\//\\/}\\1/" "$tmp"
  done
  cat "$tmp" > "$archivo" # conserva dueño, modo e inodo
  rm -f "$tmp"
}

# ----------------------------------------------------------------------------- migrar
migrar() {
  local nombre obligatorio entrada valor actual
  declare -A NUEVO=()
  local faltan=() cambios=0
  for entrada in "${NOMBRES[@]}"; do
    nombre="${entrada%%:*}"; obligatorio="${entrada##*:}"
    valor="$(valor_de "$nombre")"
    actual="$(contenido "$nombre")"
    if [ -n "$valor" ]; then
      if [ "$valor" != "$actual" ]; then NUEVO[$nombre]="$valor"; fi
    elif [ -z "$actual" ] && [ "$obligatorio" = 1 ]; then
      faltan+=("$nombre")
    fi
  done
  if [ ${#faltan[@]} -gt 0 ]; then
    fallo "faltan secretos obligatorios (sin línea activa en los .env ni archivo): ${faltan[*]}"
  fi

  local activas=0 f k
  for k in "${CLAVES_INFRA[@]}"; do [ -z "$(g "$INFRA" "$k")" ] || activas=1; done
  for k in "${CLAVES_API[@]}"; do [ -z "$(g "$API" "$k")" ] || activas=1; done
  for k in "${CLAVES_AI[@]}"; do [ -z "$(g "$AI" "$k")" ] || activas=1; done

  if [ "$SIMULAR" = 1 ]; then
    log "(simulación) carpeta: $SECRETS_DIR (0700, dueño $DUENO)"
    for entrada in "${NOMBRES[@]}"; do
      nombre="${entrada%%:*}"
      if [ -n "${NUEVO[$nombre]+x}" ]; then log "(simulación) escribiría $nombre"; fi
    done
    [ "$activas" = 1 ] && log "(simulación) respaldaría y comentaría líneas de los .env" \
      || log "(simulación) los .env no tienen líneas activas que migrar"
    return 0
  fi

  mkdir -p "$SECRETS_DIR"
  chmod 0700 "$SECRETS_DIR"

  if [ "$activas" = 1 ]; then
    local ts dir; ts="$(date -u +%Y%m%dT%H%M%SZ)"; dir="$RESPALDOS/$ts"
    mkdir -p "$dir"
    for f in "$INFRA:infra-docker.env" "$API:api.env" "$AI:ai.env"; do
      [ -f "${f%%:*}" ] && cp -p "${f%%:*}" "$dir/${f##*:}"
    done
    chmod -R go-rwx "$RESPALDOS"
    log "respaldo de los .env en $dir"
  fi

  for entrada in "${NOMBRES[@]}"; do
    nombre="${entrada%%:*}"
    if [ -n "${NUEVO[$nombre]+x}" ]; then
      printf '%s' "${NUEVO[$nombre]}" > "$SECRETS_DIR/$nombre"
      log "escrito: $nombre"; cambios=1
    elif [ ! -f "$SECRETS_DIR/$nombre" ]; then
      : > "$SECRETS_DIR/$nombre" # opcional sin valor: archivo vacío = "no configurado"
      log "creado vacío (opcional): $nombre"; cambios=1
    fi
  done
  ajustar_permisos

  if [ "$activas" = 1 ]; then
    comentar_lineas "$INFRA" "${CLAVES_INFRA[@]}"
    comentar_lineas "$API" "${CLAVES_API[@]}"
    comentar_lineas "$AI" "${CLAVES_AI[@]}"
    log "líneas de los .env comentadas (siguen ahí para volver atrás; --purgar-env las borra)"
  fi
  [ "$cambios" = 1 ] || [ "$activas" = 1 ] || log "sin cambios (ya estaba migrado)"
  log "siguiente: scripts/secretos-a-docker.sh --verificar y luego docker compose ... up -d"
}

# --------------------------------------------------------------------------- verificar
verificar() {
  local problemas=0 entrada nombre obligatorio f modo dueno grupo
  [ -d "$SECRETS_DIR" ] || fallo "no existe $SECRETS_DIR (¿falta migrar?)"
  log "carpeta $SECRETS_DIR: $(stat -c '%a %U:%G' "$SECRETS_DIR") (esperado 700)"
  [ "$(stat -c %a "$SECRETS_DIR")" = 700 ] || { log "FALTA: la carpeta debe ser 700"; problemas=1; }
  for entrada in "${NOMBRES[@]}"; do
    nombre="${entrada%%:*}"; obligatorio="${entrada##*:}"; f="$SECRETS_DIR/$nombre"
    if [ ! -f "$f" ]; then log "FALTA archivo: $nombre"; problemas=1; continue; fi
    modo="$(stat -c %a "$f")"; dueno="$(stat -c %u "$f")"; grupo="$(stat -c %g "$f")"
    if [ "$modo" != 440 ] && [ "$modo" != 400 ] && [ "$modo" != 600 ]; then
      log "PERMISOS $nombre: $modo (esperado 440)"; problemas=1
    fi
    if [ "$modo" = 440 ] && [ "$grupo" != "$SECRETS_GID" ]; then
      log "GRUPO $nombre: $grupo (esperado $SECRETS_GID, el de group_add)"; problemas=1
    fi
    [ "$dueno" = "$(id -u "$DUENO" 2>/dev/null || echo "$DUENO")" ] || { log "DUEÑO $nombre: uid $dueno (esperado $DUENO)"; problemas=1; }
    if [ "$obligatorio" = 1 ] && [ ! -s "$f" ]; then log "VACÍO (obligatorio): $nombre"; problemas=1; fi
  done
  local e conocido
  for f in "$SECRETS_DIR"/*; do
    [ -f "$f" ] || continue
    nombre="$(basename "$f")"; conocido=0
    for e in "${NOMBRES[@]}"; do [ "${e%%:*}" = "$nombre" ] && conocido=1; done
    [ "$conocido" = 1 ] || { log "SOBRA archivo: $nombre"; problemas=1; }
  done

  # Líneas activas que siguen en los .env (solo nombres).
  local k
  for k in "${CLAVES_INFRA[@]}"; do [ -z "$(g "$INFRA" "$k")" ] || { log "SIGUE ACTIVA en infra/docker/.env: $k"; problemas=1; }; done
  for k in "${CLAVES_API[@]}"; do [ -z "$(g "$API" "$k")" ] || { log "SIGUE ACTIVA en apps/api/.env: $k"; problemas=1; }; done
  for k in "${CLAVES_AI[@]}"; do [ -z "$(g "$AI" "$k")" ] || { log "SIGUE ACTIVA en apps/ai/.env: $k"; problemas=1; }; done
  for k in "${PENDIENTES[@]}"; do
    for f in "$API" "$AI"; do
      [ -z "$(g "$f" "$k")" ] || log "AVISO: $k sigue en ${f#"$RAIZ"/} (sin soporte _FILE en compose todavía: SECRETOS.md §6)"
    done
  done

  # Ningún valor en `docker inspect` de los contenedores del proyecto.
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    local ids inspeccion v c n=0 filtra=0
    ids="$(docker ps -aq --filter "label=com.docker.compose.project=$PROYECTO")"
    if [ -z "$ids" ]; then
      log "docker inspect: no hay contenedores del proyecto $PROYECTO (se omite)"
    else
      inspeccion="$(docker inspect $ids)"
      for entrada in "${NOMBRES[@]}"; do
        nombre="${entrada%%:*}"; v="$(contenido "$nombre")"
        [ "${#v}" -ge 8 ] || continue
        n=$((n + 1))
        if [[ "$inspeccion" == *"$v"* ]]; then log "FILTRA en docker inspect: $nombre"; filtra=1; fi
        case "$nombre" in database_*_url | database_url | redis_url) # la contraseña suelta de la URL
          c="${v#*://*:}"; c="${c%%@*}"
          if [ "${#c}" -ge 8 ] && [[ "$inspeccion" == *"$c"* ]]; then log "FILTRA en docker inspect: contraseña de $nombre"; filtra=1; fi ;;
        esac
      done
      [ "$filtra" = 0 ] && log "docker inspect: ninguno de los $n valores aparece en Env de $(wc -w <<<"$ids") contenedores" || problemas=1
    fi
  else
    log "AVISO: sin Docker accesible: no se comprobó docker inspect"
  fi

  [ "$problemas" = 0 ] && { log "verificación correcta"; return 0; }
  log "verificación con problemas (arriba)"; return 1
}

# ---------------------------------------------------------------------------- revertir
revertir() {
  [ -d "$RESPALDOS" ] || fallo "no hay respaldos de .env en $RESPALDOS"
  local ultimo f destino
  ultimo="$(find "$RESPALDOS" -mindepth 1 -maxdepth 1 -type d | sort | tail -n1)"
  [ -n "$ultimo" ] || fallo "no hay respaldos de .env en $RESPALDOS"
  for f in "infra-docker.env:$INFRA" "api.env:$API" "ai.env:$AI"; do
    destino="${f##*:}"
    [ -f "$ultimo/${f%%:*}" ] || continue
    if [ "$SIMULAR" = 1 ]; then log "(simulación) restauraría $destino desde $ultimo"; continue; fi
    cat "$ultimo/${f%%:*}" > "$destino"
    log "restaurado ${destino#"$RAIZ"/} desde $ultimo"
  done
  log "los archivos de $SECRETS_DIR se conservan. Para volver al compose anterior: ver SECRETOS.md §4"
}

# ------------------------------------------------------------------------------ purgar
purgar() {
  local f
  for f in "$INFRA" "$API" "$AI"; do
    [ -f "$f" ] || continue
    if [ "$SIMULAR" = 1 ]; then log "(simulación) borraría líneas migradas de ${f#"$RAIZ"/}"; continue; fi
    local tmp; tmp="$(mktemp)"
    { grep -vF -- "$MARCA" "$f" || true; } > "$tmp"
    cat "$tmp" > "$f"; rm -f "$tmp"
    log "líneas migradas borradas de ${f#"$RAIZ"/} (el respaldo en $RESPALDOS queda)"
  done
}

case "$MODO" in
  migrar) migrar ;;
  verificar) verificar ;;
  revertir) revertir ;;
  purgar) purgar ;;
esac
