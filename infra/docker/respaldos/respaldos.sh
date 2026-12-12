#!/usr/bin/env bash
# Respaldos automáticos de la base. Corre en el servicio `respaldos` de compose.yaml (imagen
# de PostgreSQL: pg_dump/pg_restore de la misma versión que el servidor). Nada del host: el
# volumen `respaldos` guarda los volcados. Guía completa: docs/seguridad/RESPALDOS.md.
#
#   respaldos programar          (por defecto) bucle: un volcado al arrancar si hoy no hay ninguno
#                                y luego uno al día a la HORA (UTC) de abajo.
#   respaldos ahora              un volcado ya (verificado y con rotación).
#   respaldos listar             volcados guardados y las últimas líneas del registro.
#   respaldos verificar <arch>   pg_restore --list del volcado (¿se puede leer entero?).
#   respaldos probar <arch>      restaura en una base NUEVA (<base>_prueba_<fecha>), compara los
#                                conteos de cada tabla con la base en uso y la borra.
#   respaldos salud              0 si el último volcado bueno tiene menos de MAX_HORAS.
#
# Variables: PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE (libpq, las fija compose.yaml); la contraseña
# puede venir de un archivo (PGPASSWORD_FILE=/run/secrets/postgres_password,, SECRETOS.md) y,
# si existe, gana sobre PGPASSWORD. El resto son
# constantes: carpeta, hora UTC del volcado diario
# (08 = 03:00 en Colombia), cuántos diarios y semanales se guardan y la antigüedad máxima sana.
set -euo pipefail

# secreto de Docker (archivo) en vez de variable de entorno visible en `docker inspect`.
if [ -n "${PGPASSWORD_FILE:-}" ]; then
  [ -r "$PGPASSWORD_FILE" ] || { echo "PGPASSWORD_FILE: no se pudo leer $PGPASSWORD_FILE" >&2; exit 1; }
  PGPASSWORD="$(cat "$PGPASSWORD_FILE")"
  export PGPASSWORD
fi

DIR=/respaldos
HORA=08
DIARIOS=7
SEMANALES=4
MAX_HORAS=26
BASE="${PGDATABASE:?Falta PGDATABASE}"
REGISTRO="$DIR/registro.log"
ULTIMO="$DIR/ultimo-ok"

umask 077
mkdir -p "$DIR/diarios" "$DIR/semanales"

ahora_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }
anotar() {
  printf '%s %s\n' "$(ahora_iso)" "$*" | tee -a "$REGISTRO"
}

# Conserva los N más recientes de una carpeta (nombres con fecha: el orden alfabético es el temporal).
rotar() {
  local carpeta="$1" conservar="$2"
  find "$carpeta" -maxdepth 1 -name '*.dump' -type f | sort -r | tail -n "+$((conservar + 1))" |
    while read -r viejo; do
      rm -f -- "$viejo" "${viejo%.dump}.conteos"
      anotar "rotación: borrado $(basename "$viejo")"
    done
}

verificar() {
  local archivo="$1" lista
  lista="$(pg_restore --list "$archivo")" || return 1
  # Un volcado útil tiene datos de tablas (TABLE DATA) y no está truncado.
  grep -q ' TABLE DATA ' <<<"$lista" || return 1
  grep -c '^[0-9]' <<<"$lista" || true
}

# SQL que cuenta las filas de cada tabla ("esquema.tabla conteo", ordenado) con \gexec.
SQL_CONTEOS="select format('select %L || '' '' || count(*) from %I.%I', format('%I.%I', schemaname, tablename), schemaname, tablename)
  from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1 \gexec"

# Volcado + conteos de la MISMA instantánea: una sesión abre una transacción REPEATABLE READ,
# exporta su instantánea, pg_dump vuelca exactamente esa (--snapshot) y la misma sesión cuenta las
# filas. Así `probar` compara la base restaurada con lo que había en el volcado, aunque la base
# siga recibiendo escrituras.
volcar() {
  local salida="$1" conteos="$2" err="$3" snap linea rc=0
  coproc SESION { psql -X -Atq -v ON_ERROR_STOP=1 2>>"$err"; }
  printf '%s\n' 'begin isolation level repeatable read read only;' 'select pg_export_snapshot();' >&"${SESION[1]}"
  read -r -t 30 -u "${SESION[0]}" snap || { kill "$SESION_PID" 2>/dev/null; return 1; }
  pg_dump --snapshot="$snap" --format=custom --compress=6 --file="$salida" "$BASE" 2>>"$err" || rc=1
  if [ "$rc" = 0 ]; then
    printf '%s\n' "\o $conteos" "$SQL_CONTEOS" '\o' '\echo FIN' >&"${SESION[1]}"
    while read -r -t 600 -u "${SESION[0]}" linea; do [ "$linea" = FIN ] && break; done
    [ "$linea" = FIN ] || rc=1
  fi
  printf '%s\n' 'commit;' '\q' >&"${SESION[1]}"
  wait "$SESION_PID" 2>/dev/null || true
  return "$rc"
}

respaldar() {
  local fecha inicio tmp destino objetos tam dur filas
  fecha="$(date -u +%Y-%m-%dT%H%M%SZ)"
  inicio="$(date +%s)"
  tmp="$DIR/.en-curso-$fecha"
  destino="$DIR/diarios/$BASE-$fecha.dump"
  if ! volcar "$tmp.dump" "$tmp.conteos" "$tmp.err"; then
    anotar "ERROR volcado: $(tr '\n' ' ' <"$tmp.err" | cut -c1-300)"
    rm -f -- "$tmp.dump" "$tmp.conteos" "$tmp.err"
    return 1
  fi
  rm -f -- "$tmp.err"
  if ! objetos="$(verificar "$tmp.dump")"; then
    anotar "ERROR verificación: el volcado $fecha no se puede leer con pg_restore --list o no trae datos de tablas"
    rm -f -- "$tmp.dump" "$tmp.conteos"
    return 1
  fi
  mv -f -- "$tmp.conteos" "${destino%.dump}.conteos"
  mv -f -- "$tmp.dump" "$destino"
  tam="$(du -h "$destino" | cut -f1)"
  dur="$(($(date +%s) - inicio))"
  filas="$(awk '{s += $2} END {print s + 0}' "${destino%.dump}.conteos")"
  # Semanal: uno cada 7 días (enlace duro: no ocupa más espacio que el diario).
  if [ -z "$(find "$DIR/semanales" -maxdepth 1 -name '*.dump' -type f -mtime -6 | head -n1)" ]; then
    ln -f -- "$destino" "$DIR/semanales/$(basename "$destino")"
    ln -f -- "${destino%.dump}.conteos" "$DIR/semanales/$(basename "${destino%.dump}").conteos"
  fi
  rotar "$DIR/diarios" "$DIARIOS"
  rotar "$DIR/semanales" "$SEMANALES"
  date +%s >"$ULTIMO"
  anotar "ok $(basename "$destino") $tam $objetos objetos $filas filas ${dur}s"
}

# ¿Ya hay un volcado bueno de hoy (UTC) hecho A LA HORA PROGRAMADA o después? Uno anterior (p. ej.
# el del arranque de un despliegue a las 04:00) no cuenta: si contara, el siguiente sería mañana a
# la hora programada y el hueco superaría MAX_HORAS (falsa alarma "unhealthy").
hecho_hoy() {
  local f hora
  for f in "$DIR/diarios/$BASE-$(date -u +%Y-%m-%d)T"*.dump; do
    [ -f "$f" ] || continue
    hora="${f##*T}"
    hora="${hora:0:2}"
    [ "$((10#$hora))" -ge "$((10#$HORA))" ] && return 0
  done
  return 1
}

programar() {
  # PID 1 del contenedor: sin esto `docker stop` esperaría 10 s y lo mataría.
  trap 'anotar "detenido"; exit 0' TERM INT
  anotar "programado: diario a las ${HORA}:00 UTC; se conservan $DIARIOS diarios y $SEMANALES semanales"
  while true; do
    # Sin ningún volcado bueno (despliegue nuevo): uno ya, sin esperar a la hora programada.
    # Un fallo (base reiniciándose) se reintenta en el siguiente ciclo (5 min).
    if [ ! -f "$ULTIMO" ] || { ! hecho_hoy && [ "$(date -u +%H)" -ge "$((10#$HORA))" ]; }; then
      respaldar || true
    fi
    sleep 300 &
    wait $!
  done
}

listar() {
  echo "Diarios:"; ls -lh "$DIR/diarios" 2>/dev/null | tail -n +2 || true
  echo "Semanales:"; ls -lh "$DIR/semanales" 2>/dev/null | tail -n +2 || true
  echo "Registro (últimas 15 líneas):"; tail -n 15 "$REGISTRO" 2>/dev/null || true
}

# Conteos exactos de todas las tablas de una base (mismo formato que los .conteos del volcado).
conteos() {
  psql -X -Atq -d "$1" -v ON_ERROR_STOP=1 <<<"$SQL_CONTEOS"
}

PRUEBA=""
probar() {
  local archivo="$1" esperado origen
  [ -f "$archivo" ] || { echo "No existe $archivo" >&2; exit 2; }
  PRUEBA="${BASE}_prueba_$(date -u +%Y%m%d%H%M%S)"
  echo "[probar] restaurando $(basename "$archivo") en la base nueva $PRUEBA"
  createdb "$PRUEBA"
  # La base de prueba se borra siempre al salir (bien o mal).
  trap '[ -z "$PRUEBA" ] || dropdb --if-exists "$PRUEBA" >/dev/null 2>&1 || true' EXIT
  pg_restore --exit-on-error --dbname="$PRUEBA" "$archivo"
  conteos "$PRUEBA" >/tmp/conteos-restaurada
  esperado="${archivo%.dump}.conteos"
  if [ -f "$esperado" ]; then
    origen="los conteos guardados con el volcado (misma instantánea)"
  else
    # Volcado sin .conteos (hecho a mano): contra la base en uso; lo escrito después del volcado
    # también cuenta como diferencia.
    esperado=/tmp/conteos-origen
    conteos "$BASE" >"$esperado"
    origen="la base en uso (sin .conteos: puede haber diferencias por lo escrito después)"
  fi
  echo "[probar] comparando con $origen"
  echo "[probar] tablas: $(wc -l </tmp/conteos-restaurada) · filas restauradas: $(awk '{s += $2} END {print s + 0}' /tmp/conteos-restaurada)"
  if diff "$esperado" /tmp/conteos-restaurada; then
    echo "[probar] OK: mismos conteos en todas las tablas"
  else
    echo "[probar] DIFERENCIAS (arriba: < esperado, > restaurada)"
    exit 1
  fi
}

salud() {
  [ -f "$ULTIMO" ] || { echo "sin ningún respaldo bueno todavía"; exit 1; }
  local edad=$(($(date +%s) - $(cat "$ULTIMO")))
  if [ "$edad" -gt "$((MAX_HORAS * 3600))" ]; then
    echo "último respaldo bueno hace $((edad / 3600)) h (máximo $MAX_HORAS h)"
    exit 1
  fi
  echo "último respaldo bueno hace $((edad / 60)) min"
}

case "${1:-programar}" in
  programar) programar ;;
  ahora) respaldar ;;
  listar) listar ;;
  verificar)
    [ -n "${2:-}" ] || { echo "uso: respaldos verificar <archivo>" >&2; exit 2; }
    if n="$(verificar "$2")"; then echo "legible: $n objetos"; else echo "NO se puede leer" >&2; exit 1; fi
    ;;
  probar)
    [ -n "${2:-}" ] || { echo "uso: respaldos probar <archivo>" >&2; exit 2; }
    probar "$2"
    ;;
  salud) salud ;;
  *) sed -n '2,18p' "$0"; exit 2 ;;
esac
