#!/usr/bin/env bash
# Respaldo EXTERNO (fuera del servidor) de los archivos subidos y de los volcados de la base.
# Corre en el servicio `respaldo-externo` de compose.yaml. Guía: docs/seguridad/RESPALDO-EXTERNO.md.
#
#   respaldo-externo programar          (por defecto) bucle: una copia al arrancar si nunca hubo una
#                                       buena y luego una al día a RESPALDO_EXT_HORA (UTC).
#   respaldo-externo ahora              una copia ya (incremental).
#   respaldo-externo estado             una línea clave=valor para scripts/vigilar.sh.
#   respaldo-externo listar             qué hay en el destino (sin descifrar nombres) y el registro.
#   respaldo-externo restaurar <dir>    baja TODO a <dir> (media/, base/) y verifica.
#   respaldo-externo probar             baja a una carpeta temporal, compara con el origen y
#                                       comprueba el último volcado con pg_restore --list.
#   respaldo-externo rclone <args>      rclone ya configurado (CIF: = destino descifrado, EXT: = crudo).
#   respaldo-externo salud              0 si no está configurado o la última copia buena es reciente.
#
# QUÉ SUBE (rclone, incremental: solo lo nuevo o cambiado; cifrado del lado del cliente con el
# backend `crypt` de rclone: el proveedor solo ve bytes y nombres cifrados):
#   media/            espejo de los archivos subidos (volumen `storage`, solo lectura).
#   archivo-media/<f> lo que cambió o se borró en el origen desde la copia anterior (la carpeta
#                     lleva la fecha de la corrida): un borrado por error o un ransomware no se
#                     propaga al destino de forma irrecuperable. Se purga a los RETENCION_DIAS.
#   base/             los volcados del servicio `respaldos` (.dump y .conteos); los de más de
#                     RETENCION_DIAS se borran del destino.
#
# CONFIGURACIÓN. No secreta (variables de entorno, ver .env.example):
#   RESPALDO_EXT_PROVEEDOR   Cloudflare (R2, por defecto), Other (Backblaze B2 y otros), Minio…
#   RESPALDO_EXT_ENDPOINT    https://<cuenta>.r2.cloudflarestorage.com  (B2: https://s3.<región>.backblazeb2.com)
#   RESPALDO_EXT_REGION      auto (R2) o la región del proveedor
#   RESPALDO_EXT_BUCKET      nombre del bucket (debe existir; las claves no necesitan crearlo)
#   RESPALDO_EXT_PREFIJO     carpeta dentro del bucket (por defecto «inmobiliaria»)
#   RESPALDO_EXT_RETENCION_DIAS  días que se conservan lo borrado/cambiado y los volcados (30)
#   RESPALDO_EXT_HORA        hora UTC de la copia diaria (9 = 04:00 en Colombia, tras el volcado de las 08)
#   RESPALDO_EXT_ANCHO_BANDA tope de subida, p. ej. 2M (vacío = sin tope)
# Secretos (archivos de Docker, patrón NOMBRE_FILE; vacío = «sin configurar»):
#   RESPALDO_EXT_ACCESS_KEY_ID_FILE, RESPALDO_EXT_SECRET_ACCESS_KEY_FILE, RESPALDO_EXT_CRYPT_PASSWORD_FILE
#   y, opcional, RESPALDO_EXT_CRYPT_SALT_FILE (segunda contraseña de crypt).
# Sin credenciales o sin cifrado el servicio NO falla: queda «sin configurar» y vigilar.sh lo avisa.
set -euo pipefail

ORIGEN_STORAGE="${ORIGEN_STORAGE:-/origen/storage}"
ORIGEN_BASE="${ORIGEN_BASE:-/origen/respaldos/diarios}"
ESTADO="${RESPALDO_EXT_ESTADO:-/estado}"
PROVEEDOR="${RESPALDO_EXT_PROVEEDOR:-Cloudflare}"
ENDPOINT="${RESPALDO_EXT_ENDPOINT:-}"
REGION="${RESPALDO_EXT_REGION:-auto}"
BUCKET="${RESPALDO_EXT_BUCKET:-}"
PREFIJO="${RESPALDO_EXT_PREFIJO:-inmobiliaria}"
RETENCION="${RESPALDO_EXT_RETENCION_DIAS:-30}"
HORA="${RESPALDO_EXT_HORA:-9}"
ANCHO="${RESPALDO_EXT_ANCHO_BANDA:-}"
MAX_HORAS=26      # misma antigüedad sana que el volcado diario
REINTENTO_MIN=30  # tras un fallo se reintenta a los 30 min
MAX_BORRADOS=500  # tope de borrados por corrida (freno contra un origen vaciado por error)
REGISTRO="$ESTADO/registro.log"

umask 077
mkdir -p "$ESTADO"
ahora_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }
anotar() { printf '%s %s\n' "$(ahora_iso)" "$*" | tee -a "$REGISTRO"; }
# El registro no crece sin fin (se conservan las últimas 2000 líneas).
recortar_registro() {
  [ "$(wc -l <"$REGISTRO" 2>/dev/null || echo 0)" -gt 4000 ] && tail -n 2000 "$REGISTRO" >"$REGISTRO.tmp" && mv -f "$REGISTRO.tmp" "$REGISTRO"
  return 0
}

# Lee un secreto de archivo (NOMBRE_FILE) o, si no hay archivo, la variable NOMBRE; sin salto final.
secreto() {
  local nombre="$1" f="${1}_FILE"
  if [ -n "${!f:-}" ]; then
    [ -r "${!f}" ] || { echo "$f: no se pudo leer ${!f}" >&2; return 1; }
    tr -d '\r\n' <"${!f}"
  else
    printf '%s' "${!nombre:-}"
  fi
}

# --- rclone con la configuración en variables de entorno (nada se escribe a disco) ---
FALTA=()
configurar() {
  local ak sk cp salt
  ak="$(secreto RESPALDO_EXT_ACCESS_KEY_ID)"
  sk="$(secreto RESPALDO_EXT_SECRET_ACCESS_KEY)"
  cp="$(secreto RESPALDO_EXT_CRYPT_PASSWORD)"
  salt="$(secreto RESPALDO_EXT_CRYPT_SALT)"
  FALTA=()
  [ -n "$ak" ] || FALTA+=("clave de acceso")
  [ -n "$sk" ] || FALTA+=("clave secreta")
  [ -n "$cp" ] || FALTA+=("contraseña de cifrado")
  [ -n "$BUCKET" ] || FALTA+=("bucket")
  [ -n "$ENDPOINT" ] || FALTA+=("endpoint")
  [ ${#FALTA[@]} -eq 0 ] || return 1
  : >/tmp/rclone.conf
  export RCLONE_CONFIG=/tmp/rclone.conf HOME=/tmp
  export RCLONE_CONFIG_EXT_TYPE=s3 RCLONE_CONFIG_EXT_PROVIDER="$PROVEEDOR"
  export RCLONE_CONFIG_EXT_ENDPOINT="$ENDPOINT" RCLONE_CONFIG_EXT_REGION="$REGION"
  export RCLONE_CONFIG_EXT_ACCESS_KEY_ID="$ak" RCLONE_CONFIG_EXT_SECRET_ACCESS_KEY="$sk"
  # Un token limitado al bucket no puede crearlo ni consultarlo: que no lo intente.
  export RCLONE_CONFIG_EXT_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_CIF_TYPE=crypt RCLONE_CONFIG_CIF_REMOTE="EXT:$BUCKET/$PREFIJO"
  export RCLONE_CONFIG_CIF_FILENAME_ENCRYPTION=standard RCLONE_CONFIG_CIF_DIRECTORY_NAME_ENCRYPTION=true
  RCLONE_CONFIG_CIF_PASSWORD="$(rclone obscure "$cp")"
  export RCLONE_CONFIG_CIF_PASSWORD
  if [ -n "$salt" ]; then
    RCLONE_CONFIG_CIF_PASSWORD2="$(rclone obscure "$salt")"
    export RCLONE_CONFIG_CIF_PASSWORD2
  fi
}

# Prioridad baja de CPU y de disco: el servidor puede estar ocupado con otras tareas.
BAJA=(nice -n 19)
ionice -c3 true 2>/dev/null && BAJA=(nice -n 19 ionice -c3)
BANDA=()
[ -z "$ANCHO" ] || BANDA=(--bwlimit "$ANCHO")
rc() { "${BAJA[@]}" rclone --stats 0 --retries 3 --low-level-retries 5 --fast-list "$@"; }

sin_configurar() {
  printf 'sin-configurar falta=%s\n' "$(IFS=,; echo "${FALTA[*]// /_}")" >"$ESTADO/config"
}

copiar() {
  local fecha inicio dest n_origen n_dest nuevos rcsal=0 salida
  fecha="$(date -u +%Y-%m-%dT%H%M%SZ)"
  inicio="$(date +%s)"
  date +%s >"$ESTADO/ultimo-intento"

  # 1) Archivos subidos. Protección: un origen VACÍO frente a un destino con datos es casi seguro
  #    un volumen sin montar; no se sincroniza (se perdería la vista actual del espejo).
  if [ -d "$ORIGEN_STORAGE" ]; then
    n_origen="$(find "$ORIGEN_STORAGE" -type f 2>/dev/null | head -n 1000 | wc -l)"
    n_dest="$(rc lsf CIF:media --files-only -R 2>/dev/null | head -n 1 | wc -l || true)"
    if [ "$n_origen" -eq 0 ] && [ "$n_dest" -gt 0 ]; then
      anotar "ERROR media: el origen $ORIGEN_STORAGE está vacío pero el destino tiene archivos; no se sincroniza"
      echo "origen de archivos vacío frente a un destino con datos" >"$ESTADO/ultimo-error"
      return 1
    fi
    : >/tmp/ultima-sync.log
    rc sync "$ORIGEN_STORAGE" CIF:media --backup-dir "CIF:archivo-media/$fecha" \
      --max-delete "$MAX_BORRADOS" --transfers 2 --checkers 4 "${BANDA[@]}" \
      --log-level INFO --log-file /tmp/ultima-sync.log || rcsal=1
    salida="$(grep -v ': Copied \|: Deleted\|: Moved\|: Unchanged' /tmp/ultima-sync.log | tail -n 5 || true)"
    nuevos="$(grep -c ': Copied (new)\|: Copied (replaced existing)' /tmp/ultima-sync.log || true)"
    if [ "$rcsal" = 1 ]; then
      anotar "ERROR media: $(tr '\n' ' ' <<<"$salida" | tail -c 400)"
      tr '\n' ' ' <<<"$salida" | tail -c 300 >"$ESTADO/ultimo-error"
      return 1
    fi
    anotar "media: sincronizado ($nuevos archivos subidos)"
  fi

  # 2) Volcados de la base (.dump y su .conteos): se copian, no se espejan (la rotación del
  #    origen no borra del destino; el destino rota por antigüedad).
  if [ -d "$ORIGEN_BASE" ]; then
    if ! salida="$(rc copy "$ORIGEN_BASE" CIF:base --include '*.dump' --include '*.conteos' \
      --transfers 2 "${BANDA[@]}" 2>&1)"; then
      anotar "ERROR base: $(tr '\n' ' ' <<<"$salida" | tail -c 400)"
      tr '\n' ' ' <<<"$salida" | tail -c 300 >"$ESTADO/ultimo-error"
      return 1
    fi
    # Comprobación: lo que hay en el origen existe en el destino con el mismo tamaño.
    if ! salida="$(rc check "$ORIGEN_BASE" CIF:base --include '*.dump' --include '*.conteos' \
      --size-only --one-way 2>&1)"; then
      anotar "ERROR base: la comprobación posterior a la subida falló: $(tr '\n' ' ' <<<"$salida" | tail -c 300)"
      echo "la comprobación de los volcados subidos falló" >"$ESTADO/ultimo-error"
      return 1
    fi
    anotar "base: volcados copiados y comprobados"
  fi

  # 3) Retención: volcados viejos y carpetas de «lo borrado/cambiado» más viejas que RETENCION días.
  rc delete CIF:base --min-age "${RETENCION}d" >/dev/null 2>&1 || anotar "aviso: no se pudo aplicar la retención de volcados"
  limite="$(date -u -d "-${RETENCION} days" +%Y-%m-%dT%H%M%SZ)"
  while IFS= read -r d; do
    d="${d%/}"
    [ -n "$d" ] || continue
    if [[ "$d" < "$limite" ]]; then
      rc purge "CIF:archivo-media/$d" && anotar "retención: purgado archivo-media/$d"
    fi
  done < <(rc lsf CIF:archivo-media --dirs-only 2>/dev/null || true)

  date +%s >"$ESTADO/ultimo-ok"
  rm -f "$ESTADO/ultimo-error"
  anotar "ok copia externa completa en $(($(date +%s) - inicio))s (retención ${RETENCION} días)"
  recortar_registro
}

respaldar() {
  exec 9>"$ESTADO/.candado"
  flock -n 9 || { anotar "ya hay una copia en curso"; return 0; }
  if ! configurar; then
    local previo; previo="$(cat "$ESTADO/config" 2>/dev/null || true)"
    sin_configurar
    # Una sola línea en el registro mientras siga igual (no una cada 5 minutos).
    [ "$previo" = "$(cat "$ESTADO/config")" ] || anotar "respaldo externo sin configurar (falta: ${FALTA[*]})"
    return 0
  fi
  echo configurado >"$ESTADO/config"
  copiar || return 1
}

hecho_hoy() { # ¿hay una copia buena de hoy (UTC) hecha a la hora programada o después?
  [ -f "$ESTADO/ultimo-ok" ] || return 1
  local t; t="$(cat "$ESTADO/ultimo-ok")"
  [ "$(date -u -d "@$t" +%F)" = "$(date -u +%F)" ] && [ "$((10#$(date -u -d "@$t" +%H)))" -ge "$((10#$HORA))" ]
}

programar() {
  trap 'anotar "detenido"; exit 0' TERM INT
  configurar >/dev/null 2>&1 && echo configurado >"$ESTADO/config" || sin_configurar
  anotar "programado: diario a las ${HORA}:00 UTC; retención ${RETENCION} días; destino ${BUCKET:-<sin bucket>}/${PREFIJO}"
  while true; do
    local ultimo_intento=0 pasado
    [ -f "$ESTADO/ultimo-intento" ] && ultimo_intento="$(cat "$ESTADO/ultimo-intento")"
    pasado=$(($(date +%s) - ultimo_intento))
    # Sin ninguna copia buena: ya (con espera entre intentos); si no, a la hora programada.
    if [ ! -f "$ESTADO/ultimo-ok" ] || { ! hecho_hoy && [ "$((10#$(date -u +%H)))" -ge "$((10#$HORA))" ]; }; then
      if [ "$pasado" -ge $((REINTENTO_MIN * 60)) ] || [ ! -f "$ESTADO/ultimo-intento" ]; then
        # `sin configurar` no cuenta como intento: en cuanto haya claves empieza.
        (respaldar) || true
      fi
    fi
    sleep 300 &
    wait $!
  done
}

leer_num() { [ -f "$1" ] && tr -dc '0-9' <"$1" || true; }
leer_txt() { [ -f "$1" ] && tr -d '\n=' <"$1" | cut -c1-200 || true; }

estado() {
  local cfg ok err
  cfg="$(cat "$ESTADO/config" 2>/dev/null || echo desconocido)"
  ok="$(leer_num "$ESTADO/ultimo-ok")"
  err="$(leer_txt "$ESTADO/ultimo-error")"
  case "$cfg" in
    configurado) echo "estado=configurado ultimo_ok=${ok:-0} error=${err}" ;;
    sin-configurar*) echo "estado=sin-configurar ultimo_ok=0 ${cfg#sin-configurar }" ;;
    *) echo "estado=desconocido ultimo_ok=0" ;;
  esac
}

salud() {
  local cfg ok edad
  cfg="$(cat "$ESTADO/config" 2>/dev/null || echo desconocido)"
  case "$cfg" in sin-configurar*) echo "sin configurar (no es un fallo)"; return 0 ;; esac
  ok="$(leer_num "$ESTADO/ultimo-ok")"
  # Recién arrancado y configurado: la primera copia puede tardar (start_period del healthcheck).
  [ -n "$ok" ] || { echo "todavía sin ninguna copia externa buena"; return 1; }
  edad=$(($(date +%s) - ok))
  if [ "$edad" -gt $((MAX_HORAS * 3600)) ]; then
    echo "última copia externa buena hace $((edad / 3600)) h (máximo $MAX_HORAS h)"
    return 1
  fi
  echo "última copia externa buena hace $((edad / 60)) min"
}

requiere_config() {
  configurar || { echo "respaldo externo sin configurar (falta: ${FALTA[*]})" >&2; exit 3; }
}

listar() {
  requiere_config
  echo "Destino (nombres cifrados en el proveedor; aquí ya descifrados):"
  rc lsd CIF: || true
  rc size CIF:media 2>/dev/null | sed 's/^/media: /' || true
  rc size CIF:base 2>/dev/null | sed 's/^/base: /' || true
  echo "Carpetas de lo borrado/cambiado:"; rc lsf CIF:archivo-media --dirs-only 2>/dev/null || true
  echo "Registro (últimas 15 líneas):"; tail -n 15 "$REGISTRO" 2>/dev/null || true
}

restaurar() {
  local destino="${1:?uso: respaldo-externo restaurar <carpeta>}"
  requiere_config
  mkdir -p "$destino/media" "$destino/base"
  echo "[restaurar] bajando los archivos subidos a $destino/media"
  rc copy CIF:media "$destino/media" --transfers 4 "${BANDA[@]}"
  echo "[restaurar] bajando los volcados a $destino/base"
  rc copy CIF:base "$destino/base" --transfers 2 "${BANDA[@]}"
  echo "[restaurar] listo: $(find "$destino/media" -type f | wc -l) archivos y $(find "$destino/base" -name '*.dump' | wc -l) volcados"
}

probar() {
  requiere_config
  local tmp rc_=0 ultimo
  tmp="$(mktemp -d /tmp/probar.XXXXXX)"
  trap "rm -rf -- '$tmp'" EXIT
  restaurar "$tmp"
  echo "[probar] comparando lo descargado con el origen (tamaño y contenido)"
  if [ -d "$ORIGEN_STORAGE" ]; then
    rc check "$ORIGEN_STORAGE" "$tmp/media" --one-way || rc_=1
  fi
  ultimo="$(find "$tmp/base" -name '*.dump' -type f | sort | tail -n 1)"
  if [ -z "$ultimo" ]; then
    echo "[probar] no hay ningún volcado en el destino" >&2
    rc_=1
  elif command -v pg_restore >/dev/null && pg_restore --list "$ultimo" | grep -q ' TABLE DATA '; then
    echo "[probar] el último volcado ($(basename "$ultimo")) se descifra y pg_restore lo lee"
  else
    echo "[probar] el último volcado NO se puede leer con pg_restore --list" >&2
    rc_=1
  fi
  [ "$rc_" = 0 ] && echo "[probar] OK" || echo "[probar] FALLÓ" >&2
  return "$rc_"
}

case "${1:-programar}" in
  programar) programar ;;
  ahora) respaldar ;;
  estado) estado ;;
  salud) salud ;;
  listar) listar ;;
  restaurar) restaurar "${2:-}" ;;
  probar) probar ;;
  rclone) requiere_config; shift; rc "$@" ;; # utilidad: rclone con la configuración ya hecha (CIF: = destino cifrado)
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
