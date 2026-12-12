#!/usr/bin/env bash
# Vigilancia externa sencilla del servidor. Pensado para un timer de systemd o un cron del
# usuario EN EL SERVIDOR (ver docs/seguridad/ALERTAS-SERVIDOR.md). Solo lee: no cambia nada.
#
#   scripts/vigilar.sh            comprueba todo; sale con 0 si está bien, 1 si algo falla.
#   scripts/vigilar.sh --json     imprime el reporte (JSON) que enviaría a la API y NO lo envía.
#
# Comprueba:
#   1. GET <URL>/healthz        Caddy sirve la web (200).
#   2. GET <URL>/api/health     la API responde 200 con la base y la cola pg-boss bien (el
#      detalle de Redis se lee dentro del contenedor: por fuera no se publica).
#   3. Contenedores del proyecto: los servicios que deben estar en marcha lo están y ninguno está
#      `unhealthy` ni reiniciándose en bucle. Con el perfil `evolution`, también `evolution` y
#      `evolution-db` (WhatsApp por QR).
#   4. Antigüedad del último respaldo bueno de la base (servicio `respaldos`).
#   5. ninguna línea de WhatsApp por QR marcada «Sin recepción» (envía pero no recibe; la
#      API ya la reinició sin éxito y avisó). Solo lee `whatsapp_reception` dentro del contenedor db.
#   6. disco (el más lleno entre / y /var/lib/docker), memoria, días que le quedan al
#      certificado TLS de la web y estado del respaldo EXTERNO («sin configurar» es solo un
#      aviso de atención, no un fallo).
#
# AVISOS: al terminar REPORTA todo a la API
# (`POST /internal/infra/report`, con `docker exec` dentro del contenedor de la API y con su clave
# de servicio: nada nuevo en el servidor ni en este script). La API aplica los umbrales que el
# superadministrador edita en la consola › IA, deduplica (un aviso al fallar, recordatorios, otro
# al recuperarse) y avisa al celular, al grupo de WhatsApp y/o al correo de los destinos configurados con el
# tema «Servidor». Los umbrales NO viven aquí. Si la API no responde (está caída) el reporte no
# sale: entonces, y solo entonces, se usa VIGILAR_AVISO_URL (canal independiente, p. ej. ntfy.sh).
#
# Variables (opcionales):
#   VIGILAR_URL               URL pública a vigilar (por defecto http://127.0.0.1:${WEB_PORT:-8090})
#   VIGILAR_AVISO_URL         si está, ante un fallo con la API inalcanzable hace POST del resumen a
#                             esa URL (p. ej. un tema de ntfy.sh o un webhook propio). Con la API en
#                             marcha los avisos salen por ella (WhatsApp/correo de la consola).
#   VIGILAR_CERT_HOST         host cuyo certificado se mide (por defecto el de VIGILAR_URL; `no` =
#                             no medirlo).
#   VIGILAR_MEMINFO           archivo de memoria (por defecto /proc/meminfo; solo para pruebas).
# Constantes: proyecto de compose, servicios obligatorios y segundos por petición HTTP.
# Las antigüedades y porcentajes máximos ya NO son constantes: los edita el superadministrador.
set -uo pipefail
# Git Bash (Windows) convertiría las rutas del contenedor (/respaldos/…); en Linux no hace nada.
export MSYS_NO_PATHCONV=1

URL="${VIGILAR_URL:-http://127.0.0.1:${WEB_PORT:-8090}}"
URL="${URL%/}"
PROYECTO=inmobiliaria
SERVICIOS="db api media web respaldos redis"
# Perfil `evolution` (COMPOSE_PROFILES=evolution): se revisan solo si sus contenedores existen.
SERVICIOS_EVOLUTION="evolution evolution-db"
TIMEOUT=10
SOLO_JSON=0
[ "${1:-}" = "--json" ] && SOLO_JSON=1

FALLOS=()
CHEQUEOS=()
# Escapa un texto para JSON (comillas, barras y saltos de línea).
json_str() { printf '%s' "$1" | tr '\n\t\r' '   ' | sed 's/\\/\\\\/g; s/"/\\"/g' | cut -c1-290; }
chequeo() { # clave ok(true|false) nivel texto
  CHEQUEOS+=("{\"key\":\"$1\",\"ok\":$2,\"level\":\"$3\",\"summary\":\"$(json_str "$4")\"}")
}
# ok CLAVE texto · falla CLAVE texto (cuenta como fallo)
ok() { printf 'OK     %s\n' "$2"; chequeo "$1" true critical "$2"; }
falla() { printf 'FALLA  %s\n' "$2"; FALLOS+=("$2"); chequeo "$1" false critical "$2"; }

# --- 1 y 2: HTTP a través de Caddy (lo que ve el visitante) ---
codigo="$(curl -s -o /dev/null -w '%{http_code}' -m "$TIMEOUT" "$URL/healthz" 2>/dev/null)"
if [ "$codigo" = 200 ]; then ok web "web: $URL/healthz 200"; else falla web "web: $URL/healthz respondió ${codigo:-sin respuesta} (esperado 200)"; fi

cuerpo="$(curl -s -w '\n%{http_code}' -m "$TIMEOUT" "$URL/api/health" 2>/dev/null)"
codigo="${cuerpo##*$'\n'}"
cuerpo="${cuerpo%$'\n'*}"
if [ "$codigo" = 200 ] && grep -q '"db":"ok"' <<<"$cuerpo" && ! grep -q '"jobs":"error"' <<<"$cuerpo"; then
  ok api "api: /api/health 200 (base y cola bien)"
else
  falla api "api: /api/health respondió ${codigo:-sin respuesta}: $(tr -d '\n' <<<"$cuerpo" | cut -c1-200)"
fi
# por fuera /api/health solo dice el estado y la base. El detalle (cola, Redis) se lee por
# la red interna, dentro del contenedor de la API (solo lectura).
api_id=""
if command -v docker >/dev/null 2>&1; then
  api_id="$(docker ps -q --filter "label=com.docker.compose.project=$PROYECTO" \
    --filter 'label=com.docker.compose.service=api' 2>/dev/null | head -n1)"
  if [ -n "$api_id" ]; then
    interno="$(docker exec "$api_id" wget -qO- -T "$TIMEOUT" http://127.0.0.1:4100/health 2>/dev/null)"
    [ -n "$interno" ] && cuerpo="$interno"
  fi
fi
# con Redis caído la API sigue (respaldo en PostgreSQL) pero se avisa para levantarlo.
if grep -q '"redis":"degradado"' <<<"$cuerpo"; then
  falla redis "api: Redis no responde (\"redis\":\"degradado\"); la API usa PostgreSQL. Revisar el servicio redis"
elif grep -q '"redis":"ok"' <<<"$cuerpo"; then
  ok redis "api: Redis conectado"
fi

# --- 3: contenedores ---
METRICAS=()
if ! command -v docker >/dev/null 2>&1; then
  falla docker "docker no está disponible para este usuario (¿grupo docker?)"
else
  estados="$(docker ps -a --filter "label=com.docker.compose.project=$PROYECTO" \
    --format '{{.Label "com.docker.compose.service"}}|{{.State}}|{{.Status}}' 2>/dev/null)"
  for s in $SERVICIOS; do
    linea="$(grep -m1 "^$s|" <<<"$estados")"
    if [ -z "$linea" ]; then
      falla "servicio:$s" "contenedor $s: no existe en el proyecto $PROYECTO"
      continue
    fi
    estado="$(cut -d'|' -f2 <<<"$linea")"
    detalle="$(cut -d'|' -f3 <<<"$linea")"
    if [ "$estado" != running ]; then
      falla "servicio:$s" "contenedor $s: $estado ($detalle)"
    elif grep -q 'unhealthy' <<<"$detalle"; then
      falla "servicio:$s" "contenedor $s: unhealthy ($detalle)"
    else
      ok "servicio:$s" "contenedor $s: $detalle"
    fi
  done
  # (P6): WhatsApp por QR. Solo si el perfil `evolution` está activo (sus contenedores
  # existen): deben estar en marcha y sanos; si no, la vía QR de las inmobiliarias no responde.
  for s in $SERVICIOS_EVOLUTION; do
    linea="$(grep -m1 "^$s|" <<<"$estados")"
    [ -n "$linea" ] || continue
    estado="$(cut -d'|' -f2 <<<"$linea")"
    detalle="$(cut -d'|' -f3 <<<"$linea")"
    if [ "$estado" != running ] || grep -q 'unhealthy\|starting' <<<"$detalle"; then
      falla "servicio:$s" "contenedor $s (WhatsApp por QR): $estado ($detalle)"
    else
      ok "servicio:$s" "contenedor $s: $detalle"
    fi
  done
  # Cualquier otro del proyecto en mal estado (salvo los one-shot terminados bien, como migrate).
  while IFS='|' read -r s estado detalle; do
    [ -n "$s" ] || continue
    case " $SERVICIOS $SERVICIOS_EVOLUTION " in *" $s "*) continue ;; esac
    if grep -q 'unhealthy' <<<"$detalle" || [ "$estado" = restarting ]; then
      falla "servicio:$s" "contenedor $s: $detalle"
    fi
  done <<<"$estados"

  # --- 4: último respaldo bueno (la API compara su antigüedad con el máximo editable) ---
  contenedor="$(docker ps -q --filter "label=com.docker.compose.project=$PROYECTO" \
    --filter 'label=com.docker.compose.service=respaldos' 2>/dev/null | head -n1)"
  if [ -z "$contenedor" ]; then
    falla servicio:respaldos "respaldos: el servicio no está en marcha"
  else
    marca="$(docker exec "$contenedor" cat /respaldos/ultimo-ok 2>/dev/null | tr -dc '0-9')"
    if [ -z "$marca" ]; then
      METRICAS+=('"backupAgeHours":null')
      printf 'FALLA  %s\n' "respaldos: todavía no hay ningún respaldo bueno (ver: docker exec $contenedor respaldos listar)"
      FALLOS+=("respaldos: todavía no hay ningún respaldo bueno")
    else
      edad=$(($(date +%s) - marca))
      METRICAS+=("\"backupAgeHours\":$((edad / 3600)).$(((edad % 3600) * 10 / 3600))")
      printf 'OK     %s\n' "respaldos: el último bueno es de hace $((edad / 60)) min"
    fi
  fi

  # --- respaldo externo (fuera del servidor). `sin-configurar` no es un fallo: es un aviso. ---
  contenedor="$(docker ps -q --filter "label=com.docker.compose.project=$PROYECTO" \
    --filter 'label=com.docker.compose.service=respaldo-externo' 2>/dev/null | head -n1)"
  if [ -n "$contenedor" ]; then
    est="$(docker exec "$contenedor" respaldo-externo estado 2>/dev/null)"
    if grep -q 'estado=sin-configurar' <<<"$est"; then
      METRICAS+=('"externalBackup":{"configured":false}')
      printf 'AVISO  %s\n' "respaldo externo sin configurar (fotos, videos y respaldos solo están en este servidor; docs/seguridad/RESPALDO-EXTERNO.md)"
    elif grep -q 'estado=configurado' <<<"$est"; then
      marca="$(sed -n 's/.*ultimo_ok=\([0-9]*\).*/\1/p' <<<"$est")"
      err="$(sed -n 's/.* error=\(.*\)$/\1/p' <<<"$est")"
      if [ -z "$marca" ] || [ "$marca" = 0 ]; then edad_ext=null; else
        e=$(($(date +%s) - marca)); edad_ext="$((e / 3600)).$(((e % 3600) * 10 / 3600))"
      fi
      METRICAS+=("\"externalBackup\":{\"configured\":true,\"ageHours\":$edad_ext,\"error\":\"$(json_str "$err")\"}")
      if [ "$edad_ext" = null ]; then printf 'AVISO  %s\n' "respaldo externo: todavía sin ninguna copia buena"; else
        printf 'OK     %s\n' "respaldo externo: última copia buena hace ${edad_ext} h"; fi
    fi
  fi

  # --- 5: líneas de WhatsApp por QR sin recepción ---
  db="$(docker ps -q --filter "label=com.docker.compose.project=$PROYECTO" \
    --filter 'label=com.docker.compose.service=db' 2>/dev/null | head -n1)"
  consulta="SELECT n.name || ' ' || coalesce(n.phone_e164, '') || ' desde ' ||
      to_char(r.since AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI')
    FROM public.whatsapp_reception r
    JOIN public.whatsapp_channels c ON c.id = r.channel_id
    JOIN public.whatsapp_numbers n ON n.id = c.number_id
    WHERE r.alerted_at IS NOT NULL AND c.status = 'connected'"
  # Sin la tabla (antes de la migración 0352) la consulta falla y no se reporta nada.
  if [ -n "$db" ] && sin_recepcion="$(docker exec "$db" sh -c \
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "$1"' _ "$consulta" 2>/dev/null)"; then
    if [ -n "$sin_recepcion" ]; then
      while IFS= read -r l; do
        clave="whatsapp:$(tr 'A-Z' 'a-z' <<<"${l%% desde *}" | tr -c 'a-z0-9+\n' '_' | cut -c1-60)"
        falla "$clave" "WhatsApp por QR sin recepción: $l (envía pero no recibe; volver a vincular el QR en Configuración › WhatsApp)"
      done <<<"$sin_recepcion"
    else
      ok whatsapp-recepcion "WhatsApp por QR: todas las líneas reciben"
    fi
  fi
fi

# --- 6: disco, memoria y certificado (la API compara con los umbrales editables) ---
# Disco: el más lleno entre / y la carpeta de Docker (si es otro disco).
disco="$(df -P / /var/lib/docker 2>/dev/null | awk 'NR > 1 { gsub("%", "", $5); if ($5 + 0 > m) m = $5 + 0 } END { if (NR > 1) print m }')"
if [ -n "$disco" ]; then METRICAS+=("\"diskPercent\":$disco"); printf 'OK     %s\n' "disco: ${disco}% usado"; fi
mem="$(awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { if (t > 0) printf "%.1f", (t - a) * 100 / t }' "${VIGILAR_MEMINFO:-/proc/meminfo}" 2>/dev/null)"
if [ -n "$mem" ]; then METRICAS+=("\"memoryPercent\":$mem"); printf 'OK     %s\n' "memoria: ${mem}% usada"; fi
host_cert="${VIGILAR_CERT_HOST-$(sed -E 's#^https?://([^/:]+).*#\1#' <<<"$URL")}"
if [ -n "$host_cert" ] && [ "$host_cert" != no ] && [ "${URL#https://}" != "$URL" ] && command -v openssl >/dev/null 2>&1; then
  fin="$(timeout "$TIMEOUT" openssl s_client -connect "$host_cert:443" -servername "$host_cert" </dev/null 2>/dev/null |
    openssl x509 -noout -enddate 2>/dev/null | sed 's/^notAfter=//')"
  if [ -n "$fin" ] && fin_s="$(date -d "$fin" +%s 2>/dev/null)"; then
    dias=$(((fin_s - $(date +%s)) / 86400))
    METRICAS+=("\"certDaysLeft\":$dias")
    printf 'OK     %s\n' "certificado de $host_cert: vence en $dias días"
  fi
fi

# --- Reporte a la API (avisos al celular, grupo o correo; ver cabecera) ---
metricas_json="$(IFS=,; echo "${METRICAS[*]:-}")"
reporte="{\"host\":\"$(json_str "$(hostname)")\",\"checks\":[$(IFS=,; echo "${CHEQUEOS[*]:-}")],\"metrics\":{$metricas_json}}"
if [ "$SOLO_JSON" = 1 ]; then
  echo "$reporte"
  exit 0
fi
reportado=0
if [ -n "$api_id" ]; then
  # La clave de servicio la lee el propio contenedor (secreto de Docker o variable): no sale de él.
  if docker exec "$api_id" sh -c '
    k="${API_SERVICE_KEY:-$(cat /run/secrets/api_service_key 2>/dev/null)}"
    [ -n "$k" ] || exit 3
    wget -q -T 15 -O /dev/null --header "Content-Type: application/json" \
      --header "Authorization: Bearer $k" --post-data "$1" http://127.0.0.1:4100/internal/infra/report
  ' _ "$reporte" >/dev/null 2>&1; then
    reportado=1
  else
    echo "AVISO  no se pudo reportar a la API (¿sin clave de servicio o API caída?)" >&2
  fi
fi

if [ ${#FALLOS[@]} -eq 0 ]; then
  echo "Todo bien ($(date -u +%Y-%m-%dT%H:%M:%SZ))."
  exit 0
fi

resumen="Bizzgrowth ARM: ${#FALLOS[@]} fallo(s) en $(hostname) a las $(date -u +%H:%MZ): $(printf '%s; ' "${FALLOS[@]}")"
echo "$resumen" >&2
# Con el reporte entregado, la API ya avisó por WhatsApp/correo (con deduplicación): el canal
# independiente solo se usa si la API no pudo recibirlo.
if [ "$reportado" = 0 ] && [ -n "${VIGILAR_AVISO_URL:-}" ]; then
  curl -s -m "$TIMEOUT" -o /dev/null -d "$resumen" "$VIGILAR_AVISO_URL" ||
    echo "No se pudo enviar el aviso a VIGILAR_AVISO_URL" >&2
fi
exit 1
