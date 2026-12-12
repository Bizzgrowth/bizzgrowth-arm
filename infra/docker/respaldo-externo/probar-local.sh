#!/usr/bin/env bash
# Prueba AUTOMATIZADA, de punta a punta y en local, del respaldo externo:
#   1. volcado de una base de juguete + archivos «subidos» de verdad (varios tamaños, subcarpetas);
#   2. copia externa a MinIO (S3 local) con cifrado del lado del cliente;
#   3. comprueba que el proveedor NO ve nombres ni contenido en claro;
#   4. segunda copia incremental (solo lo nuevo; un borrado queda en archivo-media/) y retención;
#   5. DESASTRE: se pierden la base, el volumen de archivos y el de volcados; se restaura todo
#      desde el destino, se compara archivo por archivo (sha256) y se restaura la base con
#      `respaldos probar` (mismos conteos de todas las tablas) y con pg_restore (1000 filas);
#   6. sin credenciales el servicio no falla y lo dice.
# Solo usa el proyecto de Docker `inmo-respaldo-prueba` (nada de arm-dev ni de otros).
#   infra/docker/respaldo-externo/probar-local.sh            (sale con 0 si todo pasa)
#   CONSERVAR=1 ...                                          (no borra el banco de pruebas al final)
set -euo pipefail
cd "$(dirname "$0")/../../.."
export MSYS_NO_PATHCONV=1

COMPOSE_FILE=infra/docker/respaldo-externo/compose.prueba.yaml
C=(docker compose -p inmo-respaldo-prueba -f "$COMPOSE_FILE")
TMP="$(mktemp -d "${TMPDIR:-/tmp}/respaldo-secretos.XXXXXX")"
export PRUEBA_SECRETOS="$TMP"
PRUEBA_MINIO_USER="minio$(openssl rand -hex 4)"
PRUEBA_MINIO_PASS="$(openssl rand -hex 16)"
export PRUEBA_MINIO_USER PRUEBA_MINIO_PASS

paso() { printf '\n== %s\n' "$*"; }
pasa() { printf 'OK     %s\n' "$*"; }
falla() { printf 'FALLA  %s\n' "$*" >&2; exit 1; }
afirmar() { # descripción comando...
  local d="$1"; shift
  if "$@"; then pasa "$d"; else falla "$d"; fi
}

limpiar() {
  local rc=$?
  if [ "${CONSERVAR:-0}" = 1 ]; then
    echo "(CONSERVAR=1) banco de pruebas conservado: docker compose -p inmo-respaldo-prueba -f $COMPOSE_FILE down -v"
  else
    PRUEBA_SECRETOS="$TMP" "${C[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf -- "$TMP"
  exit "$rc"
}
trap limpiar EXIT

# Secretos de prueba (los mismos nombres que en producción) y construcción de las imágenes.
printf '%s' "$PRUEBA_MINIO_USER" >"$TMP/respaldo_ext_access_key_id"
printf '%s' "$PRUEBA_MINIO_PASS" >"$TMP/respaldo_ext_secret_access_key"
openssl rand -hex 24 | tr -d '\n' >"$TMP/respaldo_ext_crypt_password"
openssl rand -hex 24 | tr -d '\n' >"$TMP/respaldo_ext_crypt_salt"
chmod 0444 "$TMP"/respaldo_ext_*

paso "Imágenes"
docker build -q -f infra/docker/Dockerfile.respaldos -t arm-respaldos:prueba . >/dev/null
docker build -q -f infra/docker/Dockerfile.respaldo-externo -t arm-respaldo-externo:prueba . >/dev/null
pasa "imágenes construidas"

paso "Origen: base de juguete (1000 filas) + archivos subidos"
"${C[@]}" up -d minio db >/dev/null
for _ in $(seq 1 60); do
  "${C[@]}" exec -T db pg_isready -h 127.0.0.1 -U inmobiliaria -d inmobiliaria >/dev/null 2>&1 && break
  sleep 1
done
"${C[@]}" exec -T db psql -U inmobiliaria -d inmobiliaria -qc \
  "create table propiedades(id int primary key, titulo text); insert into propiedades select g, 'casa ' || g from generate_series(1,1000) g;"
"${C[@]}" run --rm -T semilla '
  mkdir -p /storage/tenant-a/fotos /storage/tenant-a/videos /storage/tenant-b/docs
  for i in $(seq 1 30); do head -c $((20000 + i * 1000)) /dev/urandom >/storage/tenant-a/fotos/foto-$i.webp; done
  head -c 6000000 /dev/urandom >/storage/tenant-a/videos/recorrido.mp4
  echo "contrato secreto de la inmobiliaria B" >/storage/tenant-b/docs/escritura-confidencial.txt
  chmod -R a+rX /storage; chmod 0777 /restaurado' >/dev/null
manifiesto() { # sha256 de todos los archivos de un volumen (ruta relativa)
  "${C[@]}" run --rm -T semilla "cd $1 && find . -type f ! -path './tenant-a/fotos/foto-1.webp' | sort | xargs sha256sum" 2>/dev/null
}
ANTES="$(manifiesto /storage)"
pasa "$(wc -l <<<"$ANTES") archivos de prueba (+1 que se borrará)"

# El volcado lo hace el servicio `respaldos` tal cual (volcado verificado + .conteos).
"${C[@]}" up -d respaldos >/dev/null
for _ in $(seq 1 60); do
  "${C[@]}" exec -T respaldos test -f /respaldos/ultimo-ok >/dev/null 2>&1 && break
  sleep 1
done
afirmar "volcado local hecho por el servicio respaldos" "${C[@]}" exec -T respaldos test -f /respaldos/ultimo-ok
DUMP="$("${C[@]}" exec -T respaldos sh -c 'ls /respaldos/diarios/*.dump | head -n1' | tr -d '\r')"
CONTEOS_ORIGEN="$("${C[@]}" exec -T respaldos cat "${DUMP%.dump}.conteos")"

# El servicio arranca solo (programar): sin ninguna copia buena hace la primera enseguida.
"${C[@]}" up -d externo >/dev/null
paso "1) Primera copia externa (la hace el propio servicio al arrancar)"
for _ in $(seq 1 90); do
  EST="$("${C[@]}" run --rm -T externo estado 2>/dev/null || true)"
  grep -q 'estado=configurado ultimo_ok=[1-9]' <<<"$EST" && break
  sleep 2
done
afirmar "estado: configurado y con una copia buena" grep -q 'estado=configurado ultimo_ok=[1-9]' <<<"$EST"
"${C[@]}" run --rm -T externo salud

paso "2) El proveedor no ve nada en claro (cifrado del lado del cliente)"
# Lectura CRUDA del bucket con las mismas claves, sin la capa de cifrado.
CRUDO="$("${C[@]}" run --rm -T --entrypoint sh externo -c '
  export RCLONE_CONFIG=/tmp/c.conf; : >$RCLONE_CONFIG
  export RCLONE_CONFIG_RAW_TYPE=s3 RCLONE_CONFIG_RAW_PROVIDER=Minio RCLONE_CONFIG_RAW_ENDPOINT=http://minio:9000
  export RCLONE_CONFIG_RAW_ACCESS_KEY_ID="$(cat $RESPALDO_EXT_ACCESS_KEY_ID_FILE)" RCLONE_CONFIG_RAW_SECRET_ACCESS_KEY="$(cat $RESPALDO_EXT_SECRET_ACCESS_KEY_FILE)"
  rclone lsf RAW:respaldos-prueba -R --files-only' | tr -d '\r')"
echo "$CRUDO" | head -n 3 | sed 's/^/        objeto: /'
afirmar "hay objetos en el destino" test -n "$CRUDO"
if grep -qiE 'foto|video|docs|tenant|escritura|\.dump|\.mp4|inmobiliaria-20' <<<"$CRUDO"; then falla "hay nombres en claro en el destino"; else pasa "ningún nombre en claro (fotos, videos, docs, tenant, .dump)"; fi

paso "3) Copia incremental: solo lo nuevo; lo borrado se archiva"
"${C[@]}" run --rm -T semilla '
  head -c 30000 /dev/urandom >/storage/tenant-a/fotos/foto-nueva.webp
  rm -f /storage/tenant-a/fotos/foto-1.webp'
SEG="$("${C[@]}" run --rm -T externo ahora)"
echo "$SEG" | sed 's/^/        /'
afirmar "segunda copia: subió solo 1 archivo (incremental)" grep -q 'media: sincronizado (1 archivos subidos)' <<<"$SEG"
ARCH="$("${C[@]}" run --rm -T externo listar 2>/dev/null | grep -A5 'borrado/cambiado' || true)"
afirmar "lo borrado quedó en archivo-media/<fecha>" grep -qE '[0-9]{4}-[0-9]{2}-[0-9]{2}T' <<<"$ARCH"
ANTES="$(manifiesto /storage)"

paso "4) Retención: una carpeta de 2020 en archivo-media se purga; la reciente se conserva"
"${C[@]}" run --rm -T --entrypoint sh externo -c 'echo viejo >/tmp/viejo.txt && respaldo-externo rclone copyto /tmp/viejo.txt CIF:archivo-media/2020-01-01T000000Z/viejo.txt' >/dev/null
"${C[@]}" run --rm -T externo ahora >/dev/null
LISTA="$("${C[@]}" run --rm -T externo rclone lsf CIF:archivo-media --dirs-only 2>/dev/null)"
if grep -q '2020-01-01T000000Z' <<<"$LISTA"; then falla "no purgó archivo-media/2020-01-01T000000Z"; else pasa "purgó archivo-media/2020-01-01T000000Z"; fi
afirmar "conservó la carpeta reciente" grep -qE '202[6-9]-[0-9]{2}-[0-9]{2}T' <<<"$LISTA"

paso "5) Prueba integrada del servicio (probar): baja a una carpeta temporal y compara con el origen"
"${C[@]}" run --rm -T externo probar

paso "6) DESASTRE: se pierden la base, el volumen de archivos y los volcados"
"${C[@]}" rm -sfv externo respaldos db >/dev/null 2>&1
docker volume rm inmo-respaldo-prueba_storage inmo-respaldo-prueba_respaldos >/dev/null
"${C[@]}" up -d db >/dev/null
for _ in $(seq 1 60); do
  "${C[@]}" exec -T db pg_isready -h 127.0.0.1 -U inmobiliaria -d inmobiliaria >/dev/null 2>&1 && break
  sleep 1
done
N="$("${C[@]}" exec -T db psql -U inmobiliaria -d inmobiliaria -tAc "select count(*) from pg_tables where tablename='propiedades'")"
afirmar "la base nueva está vacía y los volúmenes de archivos y volcados también" test "$N" = 0

paso "7) Restaurar TODO desde el destino (servidor nuevo: solo hacen falta las claves)"
"${C[@]}" run --rm -T externo restaurar /restaurado
DESPUES="$("${C[@]}" run --rm -T semilla "cd /restaurado/media && find . -type f | sort | xargs sha256sum" 2>/dev/null)"
afirmar "los archivos restaurados son idénticos (sha256) a los del origen" test "$ANTES" = "$DESPUES"
DUMP_REST="$("${C[@]}" run --rm -T --entrypoint sh verificar -c 'ls /restaurado/base/*.dump | tail -n1' | tr -d '\r')"
"${C[@]}" run --rm -T verificar probar "$DUMP_REST"
afirmar "restauración de la base con los mismos conteos de todas las tablas" true
"${C[@]}" run --rm -T --entrypoint sh verificar -c "
  createdb restaurada && pg_restore --exit-on-error --dbname=restaurada '$DUMP_REST' &&
  test \"\$(psql -d restaurada -tAc 'select count(*) from propiedades')\" = 1000"
pasa "pg_restore a una base nueva: 1000 filas de propiedades"
diff <(echo "$CONTEOS_ORIGEN") <("${C[@]}" run --rm -T --entrypoint sh verificar -c "cat '${DUMP_REST%.dump}.conteos'" | tr -d '\r') >/dev/null &&
  pasa "el .conteos bajado del destino es el mismo del volcado original"

paso "8) Sin credenciales: no falla y avisa"
SIN="$(mktemp -d "${TMPDIR:-/tmp}/respaldo-vacio.XXXXXX")"
for n in access_key_id secret_access_key crypt_password crypt_salt; do : >"$SIN/respaldo_ext_$n"; done
chmod 0444 "$SIN"/respaldo_ext_*
SALIDA="$(PRUEBA_SECRETOS="$SIN" "${C[@]}" run --rm -T --entrypoint sh externo -c '
  respaldo-externo ahora; echo "salida-ahora=$?"
  respaldo-externo estado
  respaldo-externo salud; echo "salida-salud=$?"' 2>&1)"
echo "$SALIDA" | sed 's/^/        /'
afirmar "«ahora» sin credenciales sale con 0" grep -q 'salida-ahora=0' <<<"$SALIDA"
afirmar "dice «respaldo externo sin configurar»" grep -q 'respaldo externo sin configurar' <<<"$SALIDA"
afirmar "estado=sin-configurar (lo lee vigilar.sh)" grep -q 'estado=sin-configurar' <<<"$SALIDA"
afirmar "salud sana (sin configurar no es un fallo)" grep -q 'salida-salud=0' <<<"$SALIDA"
rm -rf -- "$SIN"

printf '\nTODAS LAS COMPROBACIONES PASARON\n'
