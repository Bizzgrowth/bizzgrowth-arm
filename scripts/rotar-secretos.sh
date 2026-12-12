#!/usr/bin/env bash
# Rotación de secretos del servidor SIN perder datos. Procedimiento completo, riesgos y
# verificación: docs/seguridad/ROTACION.md. Se ejecuta EN EL SERVIDOR, desde la raíz del repo:
#
#   scripts/rotar-secretos.sh [--simular] <paso> [<paso>…]
#
# Pasos (en este orden; cada uno es independiente e idempotente):
#   respaldo        pg_dump comprimido + copia de los .env en .cache/respaldos/ (permisos 600).
#   bd              contraseñas nuevas de inmo_owner, app_user, app_admin, app_media y del
#                   superusuario (ALTER ROLE por el socket local del contenedor db) →
#                   infra/docker/.env → recrea api, media y respaldos → `migrate` de prueba.
#   ia              AI_INTERNAL_TOKEN nuevo e igual en apps/api/.env y apps/ai/.env → recrea api e ai.
#   cifrado         APP_ENCRYPTION_KEY nueva; la actual pasa a APP_ENCRYPTION_KEY_PREVIOUS →
#                   recrea api → re-cifra las credenciales guardadas → comprueba que no quede nada
#                   con la clave anterior.
#   cifrado-cerrar  quita APP_ENCRYPTION_KEY_PREVIOUS (solo si nada usa ya la clave anterior).
#   auth            BETTER_AUTH_SECRET nuevo → re-cifra los secretos TOTP de la 2FA con el nuevo →
#                   deja el viejo en BETTER_AUTH_SECRET_PREVIOUS con fin de ventana
#                   BETTER_AUTH_SECRET_PREVIOUS_UNTIL (ahora + VENTANA_AUTH_DIAS) → recrea api.
#                   IMPACTO: cierra todas las sesiones; los códigos de recuperación de la 2FA
#                   valen hasta esa fecha (ver ROTACION.md §5 y §5.1).
#   auth-cerrar     quita BETTER_AUTH_SECRET_PREVIOUS y …_UNTIL (solo si ya pasó la fecha, o con
#                   FORZAR_CIERRE=1) → recrea api.
#   verificar       salud de la API a través de Caddy y estado del cifrado.
#   todo            respaldo bd ia cifrado cifrado-cerrar auth verificar (auth-cerrar va aparte,
#                   cuando venza la ventana).
#
# Opciones (variables de entorno):
#   RAIZ=<dir>                carpeta con infra/docker/.env, apps/api/.env y apps/ai/.env (por defecto .)
#   OMITIR_ILEGIBLES=1        re-cifra aunque haya datos que YA eran ilegibles antes de rotar
#                             (p. ej. `seed-inutilizable` del seed): se dejan como están.
#   VENTANA_AUTH_DIAS=<n>     días de la ventana de los códigos de recuperación (14; máx. 30).
#   FORZAR_CIERRE=1           auth-cerrar antes de que venza la ventana.
#   COMPOSE_ARGS="<args>"     argumentos de `docker compose` (por defecto:
#                             -f infra/docker/compose.yaml)
#   --simular                 dice lo que haría sin cambiar nada.
#
# Nunca imprime secretos. Genera valores hex de 64 caracteres (seguros en URLs de PostgreSQL).
set -euo pipefail

SIMULAR=0
PASOS=()
for a in "$@"; do
  case "$a" in
    --simular) SIMULAR=1 ;;
    -h|--help) sed -n '2,37p' "$0"; exit 0 ;;
    *) PASOS+=("$a") ;;
  esac
done
[ ${#PASOS[@]} -gt 0 ] || { sed -n '2,37p' "$0"; exit 2; }

RAIZ="${RAIZ:-.}"
cd "$RAIZ"
INFRA_ENV="infra/docker/.env"
API_ENV="apps/api/.env"
AI_ENV="apps/ai/.env"
read -r -a COMPOSE <<<"${COMPOSE_ARGS:--f infra/docker/compose.yaml}"
for f in "$INFRA_ENV" "$API_ENV" "$AI_ENV"; do
  [ -f "$f" ] || { echo "No existe $RAIZ/$f" >&2; exit 1; }
done

log() { printf '[rotar] %s\n' "$*"; }
fallo() { printf '[rotar] ERROR: %s\n' "$*" >&2; exit 1; }

# con los secretos de Docker (carpeta secrets/, SECRETOS.md) el valor vigente es el ARCHIVO, que
# gana sobre el .env: rotar escribiendo el .env no tendría efecto. Se rota con SECRETOS.md §5.
if [ -d "${SECRETS_DIR:-$PWD/secrets}" ] && [ "${FORZAR_ENV:-0}" != 1 ]; then
  fallo "hay secretos de Docker en ${SECRETS_DIR:-$PWD/secrets}: rota con docs/seguridad/SECRETOS.md §5 (este script solo escribe los .env)"
fi

nuevo_secreto() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# Valor de KEY en un .env (sin comillas envolventes).
leer() {
  local v
  v="$(grep -m1 -E "^$2=" "$1" | cut -d= -f2- || true)"
  v="${v%$'\r'}"
  v="${v#\"}"; v="${v%\"}"; v="${v#\'}"; v="${v%\'}"
  printf '%s' "$v"
}

# Fija KEY=VALUE en un .env (reemplaza la línea o la añade) sin pasar el valor por sed.
fijar() {
  local file="$1" key="$2" value="$3" tmp
  if [ "$SIMULAR" = 1 ]; then log "(simulación) $file: $key=<nuevo>"; return; fi
  tmp="$(mktemp "${file}.XXXXXX")"
  KEY="$key" VALUE="$value" awk '
    BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"]; done = 0 }
    index($0, k "=") == 1 { if (!done) { print k "=" v; done = 1 }; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$file" >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

# Quita la línea KEY= de un .env (la deja comentada con la fecha, sin el valor).
quitar() {
  local file="$1" key="$2" tmp
  if [ "$SIMULAR" = 1 ]; then log "(simulación) $file: quitar $key"; return; fi
  tmp="$(mktemp "${file}.XXXXXX")"
  KEY="$key" FECHA="$(date -u +%F)" awk '
    BEGIN { k = ENVIRON["KEY"] }
    index($0, k "=") == 1 { print "# " k " retirada el " ENVIRON["FECHA"] " (rotación)"; next }
    { print }
  ' "$file" >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

# Reemplaza un texto literal en un archivo (contraseñas viejas dentro de URLs de apps/api/.env).
reemplazar() {
  local file="$1" old="$2" new="$3" tmp
  [ -n "$old" ] || return 0
  grep -qF -- "$old" "$file" || return 0
  if [ "$SIMULAR" = 1 ]; then log "(simulación) $file: contraseña vieja reemplazada en las URLs"; return; fi
  tmp="$(mktemp "${file}.XXXXXX")"
  OLD="$old" NEW="$new" awk '
    BEGIN { o = ENVIRON["OLD"]; n = ENVIRON["NEW"] }
    { out = ""; s = $0
      while ((i = index(s, o)) > 0) { out = out substr(s, 1, i - 1) n; s = substr(s, i + length(o)) }
      print out s }
  ' "$file" >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

# docker compose en un entorno LIMPIO: una variable del shell ganaría al .env (ver docs/seguridad/ROTACION.md). Se
# quitan todas las exportadas salvo las del sistema y de Docker, y BETTER_AUTH_SECRET_PREVIOUS
# (secreto para la CLI: viaja en el entorno del proceso, nunca en la línea de órdenes).
dc() {
  if [ "$SIMULAR" = 1 ]; then log "(simulación) docker compose ${*}"; return 0; fi
  (
    while read -r v; do
      case "$v" in
        PATH | HOME | USER | LANG | LC_ALL | DOCKER_* | BETTER_AUTH_SECRET_PREVIOUS) ;;
        SYSTEMROOT | SystemRoot | WINDIR | TEMP | TMP | USERPROFILE | APPDATA | LOCALAPPDATA | ProgramData | ProgramFiles | PROGRAMFILES) ;;
        *) unset "$v" 2>/dev/null || true ;;
      esac
    done < <(compgen -e)
    exec docker compose "${COMPOSE[@]}" "$@"
  )
}

esperar_api() {
  [ "$SIMULAR" = 1 ] && return 0
  local puerto
  puerto="$(leer "$INFRA_ENV" WEB_PORT)"
  for _ in $(seq 1 60); do
    if dc exec -T api wget -qO- http://127.0.0.1:4100/health >/dev/null 2>&1; then
      log "API sana (consulta a PostgreSQL correcta)"
      if command -v curl >/dev/null 2>&1 && curl -fsS -m 5 "http://127.0.0.1:${puerto:-8090}/api/health" >/dev/null 2>&1; then
        log "API sana también a través de Caddy (127.0.0.1:${puerto:-8090})"
      fi
      return 0
    fi
    sleep 2
  done
  fallo "la API no respondió /health tras recrearla (ver: docker compose logs api)"
}

cli() {
  # CLI de re-cifrado dentro de la imagen de la API (mismo código que lee los datos).
  dc run --rm --no-deps -T api node dist/rotar-secretos.mjs "$@" ${OMITIR_ILEGIBLES:+--omitir-ilegibles}
}

paso_respaldo() {
  local fecha dir usuario base
  fecha="$(date -u +%Y%m%dT%H%M%SZ)"
  dir=".cache/respaldos"
  usuario="$(leer "$INFRA_ENV" POSTGRES_USER)"
  base="$(leer "$INFRA_ENV" POSTGRES_DB)"
  if [ "$SIMULAR" = 1 ]; then log "(simulación) respaldo en $dir/antes-rotacion-$fecha.*"; return; fi
  mkdir -p "$dir" && chmod 700 "$dir"
  dc exec -T db pg_dump -U "$usuario" -d "$base" --no-owner | gzip >"$dir/antes-rotacion-$fecha.sql.gz"
  chmod 600 "$dir/antes-rotacion-$fecha.sql.gz"
  mkdir -p "$dir/env-$fecha" && chmod 700 "$dir/env-$fecha"
  cp -p "$INFRA_ENV" "$dir/env-$fecha/infra-docker.env"
  cp -p "$API_ENV" "$dir/env-$fecha/api.env"
  cp -p "$AI_ENV" "$dir/env-$fecha/ai.env"
  chmod 600 "$dir/env-$fecha/"*
  [ -s "$dir/antes-rotacion-$fecha.sql.gz" ] || fallo "el volcado quedó vacío"
  log "respaldo: $dir/antes-rotacion-$fecha.sql.gz y $dir/env-$fecha/ (contienen secretos: borrarlos al cerrar la rotación)"
}

paso_bd() {
  local usuario base clave rol viejo nuevo sql=""
  usuario="$(leer "$INFRA_ENV" POSTGRES_USER)"
  base="$(leer "$INFRA_ENV" POSTGRES_DB)"
  declare -A NUEVAS=()
  # app_media: rol del servicio de multimedia.
  local ROLES_BD=("POSTGRES_PASSWORD:$usuario" INMO_OWNER_PASSWORD:inmo_owner APP_USER_PASSWORD:app_user APP_ADMIN_PASSWORD:app_admin APP_MEDIA_PASSWORD:app_media)
  for clave in POSTGRES_PASSWORD INMO_OWNER_PASSWORD APP_USER_PASSWORD APP_ADMIN_PASSWORD APP_MEDIA_PASSWORD; do
    NUEVAS[$clave]="$(nuevo_secreto)"
  done
  # \set en el guion (stdin): las contraseñas no aparecen en la línea de órdenes de psql.
  for par in "${ROLES_BD[@]}"; do
    clave="${par%%:*}"; rol="${par#*:}"
    sql+="\\set pw '${NUEVAS[$clave]}'"$'\n'
    sql+="ALTER ROLE \"${rol}\" WITH PASSWORD :'pw';"$'\n'
  done
  log "bd: cambiando las contraseñas de $usuario, inmo_owner, app_user, app_admin y app_media"
  if [ "$SIMULAR" = 1 ]; then
    log "(simulación) psql -U $usuario -d $base < ALTER ROLE ×5"
  else
    printf '%s' "$sql" | dc exec -T db psql -v ON_ERROR_STOP=1 -q -U "$usuario" -d "$base" >/dev/null
  fi
  for par in "${ROLES_BD[@]}"; do
    clave="${par%%:*}"; rol="${par#*:}"
    viejo="$(leer "$INFRA_ENV" "$clave")"
    nuevo="${NUEVAS[$clave]}"
    fijar "$INFRA_ENV" "$clave" "$nuevo"
    # apps/api/.env puede repetir las URLs (desarrollo fuera de Docker): se cambia la contraseña
    # de CADA rol en su propia URL (`//rol:clave@`), aunque dos roles compartieran la vieja.
    reemplazar "$API_ENV" "//${rol}:${viejo}@" "//${rol}:${nuevo}@"
  done
  log "bd: recreando api, media y respaldos con las contraseñas nuevas"
  dc up -d --no-deps --force-recreate api media respaldos
  esperar_api
  log "bd: migrate de prueba (bootstrap como superusuario + migraciones con inmo_owner)"
  dc run --rm --no-deps migrate >/dev/null
  log "bd: listo"
}

paso_ia() {
  local token clave
  token="$(nuevo_secreto)"
  fijar "$API_ENV" AI_INTERNAL_TOKEN "$token"
  fijar "$AI_ENV" AI_INTERNAL_TOKEN "$token"
  log "ia: AI_INTERNAL_TOKEN nuevo en apps/api/.env y apps/ai/.env"
  # Credencial de servicio de la IA hacia la pasarela del bot (si está configurada).
  if [ -n "$(leer "$API_ENV" API_SERVICE_KEY)$(leer "$AI_ENV" API_SERVICE_KEY)" ]; then
    clave="$(nuevo_secreto)"
    fijar "$API_ENV" API_SERVICE_KEY "$clave"
    fijar "$AI_ENV" API_SERVICE_KEY "$clave"
    log "ia: API_SERVICE_KEY nueva en los dos .env"
  fi
  log "ia: recreando api e ai"
  dc up -d --no-deps --force-recreate ai api
  esperar_api
  if [ "$SIMULAR" = 0 ]; then
    for _ in $(seq 1 30); do
      dc exec -T ai python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:4200/health', timeout=2).status == 200 else 1)" >/dev/null 2>&1 && break
      sleep 2
    done
    # La API llama a la IA con el token nuevo (401 si no coinciden).
    dc exec -T api node -e "
      fetch(process.env.AI_SERVICE_URL + '/internal/ping', { headers: { 'X-Internal-Token': process.env.AI_INTERNAL_TOKEN } })
        .then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" ||
      fallo "la API no se autentica ante la IA tras el cambio (¿token distinto en los dos .env?)"
    log "ia: la API se autentica ante la IA con el token nuevo"
  fi
}

paso_cifrado() {
  local actual previas nueva
  actual="$(leer "$API_ENV" APP_ENCRYPTION_KEY)"
  previas="$(leer "$API_ENV" APP_ENCRYPTION_KEY_PREVIOUS)"
  [ -n "$actual" ] || fallo "APP_ENCRYPTION_KEY vacía en $API_ENV"
  # Antes de tocar nada: todo debe leerse con las claves de hoy (o aceptarse como ya roto).
  if [ "$SIMULAR" = 0 ]; then
    cli estado | grep '^\[datos\]' || true
    cli recifrar-datos >/dev/null ||
      fallo "hay datos que hoy ya no se pueden leer (lista arriba); revísalos o usa OMITIR_ILEGIBLES=1"
  fi
  nueva="$(nuevo_secreto)"
  fijar "$API_ENV" APP_ENCRYPTION_KEY_PREVIOUS "${actual}${previas:+,$previas}"
  fijar "$API_ENV" APP_ENCRYPTION_KEY "$nueva"
  log "cifrado: clave nueva; la anterior queda en APP_ENCRYPTION_KEY_PREVIOUS (solo para descifrar)"
  dc up -d --no-deps --force-recreate api
  esperar_api
  log "cifrado: re-cifrando las credenciales guardadas"
  cli recifrar-datos --aplicar || fallo "re-cifrado incompleto: NO quites APP_ENCRYPTION_KEY_PREVIOUS (ver ROTACION.md)"
  cli estado | grep '^\[datos\]' || true
}

paso_cifrado_cerrar() {
  local salida
  if [ -z "$(leer "$API_ENV" APP_ENCRYPTION_KEY_PREVIOUS)" ]; then log "cifrado-cerrar: no hay claves anteriores"; return; fi
  if [ "$SIMULAR" = 0 ]; then
    salida="$(cli estado)"
    printf '%s\n' "$salida" | grep '^\[datos\]' || true
    printf '%s\n' "$salida" | grep -qE '\[datos\] [0-9]+ cifrados · [0-9]+ con la clave actual · 0 con una anterior' ||
      fallo "aún hay datos con la clave anterior: ejecuta el paso cifrado de nuevo"
  fi
  quitar "$API_ENV" APP_ENCRYPTION_KEY_PREVIOUS
  dc up -d --no-deps --force-recreate api
  esperar_api
  log "cifrado-cerrar: clave anterior retirada"
}

paso_auth() {
  local viejo nuevo previas hasta dias
  viejo="$(leer "$API_ENV" BETTER_AUTH_SECRET)"
  previas="$(leer "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS)"
  [ -n "$viejo" ] || fallo "BETTER_AUTH_SECRET vacío en $API_ENV"
  dias="${VENTANA_AUTH_DIAS:-14}"
  [ "$dias" -ge 1 ] && [ "$dias" -le 30 ] || fallo "VENTANA_AUTH_DIAS debe estar entre 1 y 30 (la API no acepta más)"
  hasta="$(date -u -d "+${dias} days" +%Y-%m-%dT%H:%M:%SZ)"
  nuevo="$(nuevo_secreto)"
  fijar "$API_ENV" BETTER_AUTH_SECRET "$nuevo"
  log "auth: BETTER_AUTH_SECRET nuevo; re-cifrando los secretos TOTP (2FA) con el nuevo"
  # Para el re-cifrado, el secreto anterior viaja como variable del proceso (no en la línea de órdenes).
  if [ "$SIMULAR" = 0 ]; then
    export BETTER_AUTH_SECRET_PREVIOUS="$viejo"
    dc run --rm --no-deps -T -e BETTER_AUTH_SECRET_PREVIOUS api node dist/rotar-secretos.mjs recifrar-2fa --aplicar ${OMITIR_ILEGIBLES:+--omitir-ilegibles} ||
      { fijar "$API_ENV" BETTER_AUTH_SECRET "$viejo"; fallo "re-cifrado de la 2FA incompleto: se restauró el secreto anterior"; }
    unset BETTER_AUTH_SECRET_PREVIOUS
  fi
  # Ventana de los códigos de recuperación (ROTACION.md §5.1): las DOS variables juntas (la API no
  # arranca con el anterior sin fecha de fin). Se conservan los anteriores de una rotación previa.
  fijar "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS "${viejo}${previas:+,$previas}"
  fijar "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS_UNTIL "$hasta"
  log "auth: el secreto anterior sigue valiendo SOLO para los códigos de recuperación hasta $hasta"
  dc up -d --no-deps --force-recreate api
  esperar_api
  log "auth: listo. Todas las sesiones quedaron cerradas."
  log "auth: AVISO a los usuarios con 2FA: \"los códigos de recuperación viejos valen hasta $hasta; regenéralos en Configuración › Seguridad\""
  log "auth: después de esa fecha: scripts/rotar-secretos.sh auth-cerrar"
}

paso_auth_cerrar() {
  local hasta
  hasta="$(leer "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS_UNTIL)"
  if [ -z "$(leer "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS)" ] && [ -z "$hasta" ]; then
    log "auth-cerrar: no hay secreto anterior"
    return
  fi
  if [ -n "$hasta" ] && [ "${FORZAR_CIERRE:-0}" != 1 ] &&
    [ "$(date -u +%s)" -lt "$(date -u -d "$hasta" +%s 2>/dev/null || echo 0)" ]; then
    fallo "la ventana de los códigos de recuperación sigue abierta hasta $hasta (FORZAR_CIERRE=1 para cerrarla ya)"
  fi
  quitar "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS
  quitar "$API_ENV" BETTER_AUTH_SECRET_PREVIOUS_UNTIL
  dc up -d --no-deps --force-recreate api
  esperar_api
  log "auth-cerrar: secreto anterior retirado; los códigos de recuperación no regenerados ya no valen"
}

paso_verificar() {
  esperar_api
  [ "$SIMULAR" = 1 ] || cli estado
}

for paso in "${PASOS[@]}"; do
  case "$paso" in
    respaldo) paso_respaldo ;;
    bd) paso_bd ;;
    ia) paso_ia ;;
    cifrado) paso_cifrado ;;
    cifrado-cerrar) paso_cifrado_cerrar ;;
    auth) paso_auth ;;
    auth-cerrar) paso_auth_cerrar ;;
    verificar) paso_verificar ;;
    todo) paso_respaldo; paso_bd; paso_ia; paso_cifrado; paso_cifrado_cerrar; paso_auth; paso_verificar ;;
    *) fallo "paso desconocido: $paso (ver --help)" ;;
  esac
done
