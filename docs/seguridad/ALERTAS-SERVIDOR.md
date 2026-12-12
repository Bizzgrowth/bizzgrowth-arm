# Avisos del servidor al celular, al grupo o al correo

> **En corto:** la vigilancia del servidor reporta a la API, que aplica umbrales editables y avisa por WhatsApp o correo a los mismos destinos que los avisos de la IA.
> **Diagrama:** [secuencias](../diagramas/secuencias.md#e-falla-del-proveedor-de-ia-y-aviso-a-soporte)

`scripts/vigilar.sh` mide el estado del servidor y lo **reporta a la API**, que aplica umbrales
**editables en el panel**, deduplica y avisa por WhatsApp (celular o grupo) y/o correo, con los mismos
destinos y envío de los avisos de la IA. Controles ISO 27001 A.8.16 y A.5.24.

## 1. Qué avisa

| Aviso | Origen | Umbral (por defecto, editable) |
| --- | --- | --- |
| Servicio caído, `unhealthy` o reiniciándose | `docker ps` | — |
| Web o API sin responder (`/healthz`, `/api/health`), Redis degradado | HTTP + `docker exec` | — |
| Disco lleno (`/` y `/var/lib/docker`) | `df` | 85 % |
| Memoria (`MemAvailable`) | `/proc/meminfo` | 90 % |
| Certificado de la web por vencer | `openssl s_client` | 14 días |
| Respaldo de la base atrasado o inexistente | `respaldos` | 26 h |
| Respaldo externo atrasado o fallido; sin configurar = aviso de atención | `respaldo-externo estado` | 26 h |
| Línea de WhatsApp por QR «sin recepción» | tabla `whatsapp_reception` | — |
| La propia vigilancia dejó de reportar | job de la API cada 10 min | 45 min |

## 2. Cómo funciona

```
 timer (cada 10 min)                      API (contenedor `api`)                      destinos
 scripts/vigilar.sh ──docker exec──▶ POST /internal/infra/report ──▶ umbrales del panel
   mide servicios, disco, memoria,       (clave de servicio, red interna)            ├─ celular (WhatsApp)
   certificado, respaldos, WhatsApp      infra_alert_state: un aviso por chequeo     ├─ grupo de WhatsApp
                                         avisa al abrir / recordar / recuperar       └─ correo
```

- **Un solo envío**: `ai-alerts/deliver.ts` (`sendToTarget`), el mismo de las fallas de la IA
  (`platformTargets(deps, 'infra')`); el WhatsApp sale por la línea conectada de la inmobiliaria elegida
  en la consola.
- **Tema `infra`** («Servidor») en `ai_alert_targets.topics`: solo lo admiten los destinos de la
  **plataforma** (superadministrador, Consola › IA).
- **Deduplicación** (`infra_alert_state`, una fila por chequeo): falla nueva = un aviso (todo lo del mismo
  reporte en un mensaje); sigue fallando = recordatorio cada `repeatMinutes` (360; los de «atención»,
  una vez al día); se recupera = aviso de «resuelto»; sin destinos o sin línea, queda abierto y sale
  en cuanto haya por dónde.
- **Nada en el código**: umbrales, encendido, línea y destinos se editan en Consola › IA › «Avisos del
  servidor» y aplican en el siguiente reporte. Cada cambio queda en la auditoría (`infra_alerts.updated`).
- **Seguridad**: `/internal/infra/*` exige `API_SERVICE_KEY` (comparación en tiempo constante) y Caddy
  bloquea `/api/internal*` desde Internet; el script la lee dentro del contenedor de la API. Las rutas
  de la consola (`/platform/infra/alerts*`) usan `platform:ai:read` / `platform:ai:manage`
  ([PERMISOS.md](PERMISOS.md)). Los avisos no llevan datos de clientes ni claves.

## 3. Pantalla (Consola › IA › Avisos del servidor)

Interruptor, estado de la última revisión (rojo pasados 45 min), avisos abiertos, los cinco umbrales,
la línea de WhatsApp que envía, «Guardar umbrales» y «Enviar aviso de prueba». Los destinos son los de
«Avisos cuando la IA falla» con la casilla **Servidor**.

## 4. Cómo activarlo en tu servidor

`scripts/vigilar.sh` solo lee. Se ejecuta **en el servidor**, con un usuario con acceso a Docker, desde
la carpeta del despliegue.

1. Probarlo: `scripts/vigilar.sh --json | head -c 600` (muestra el reporte sin enviarlo) y
   `scripts/vigilar.sh; echo $?` (0 si todo está bien, 1 si algo falla).
2. Programarlo cada 10 minutos. Con cron: `*/10 * * * * cd /ruta/al/despliegue && scripts/vigilar.sh >/dev/null 2>&1`.
   Con systemd:

   ```ini
   # /etc/systemd/system/arm-vigilar.service
   [Service]
   Type=oneshot
   User=<usuario-con-docker>
   WorkingDirectory=/ruta/al/despliegue
   ExecStart=/ruta/al/despliegue/scripts/vigilar.sh

   # /etc/systemd/system/arm-vigilar.timer
   [Timer]
   OnBootSec=2min
   OnUnitActiveSec=10min
   [Install]
   WantedBy=timers.target
   ```

   y `sudo systemctl daemon-reload && sudo systemctl enable --now arm-vigilar.timer`.
3. En la consola (superadministrador, Consola › IA): en «Avisos cuando la IA falla» agrega el celular,
   grupo (`…@g.us`) o correo y marca **Servidor**; en «Avisos del servidor» elige la línea, ajusta
   umbrales y pulsa «Enviar aviso de prueba». «Última revisión hace N min» aparece en ≤ 10 min.

Variables opcionales de `vigilar.sh`: `VIGILAR_URL` (por defecto `http://127.0.0.1:${WEB_PORT:-8090}`),
`VIGILAR_CERT_HOST` (`no` = no medir el certificado) y `VIGILAR_AVISO_URL` (tema de ntfy.sh o webhook
propio, solo si el reporte no pudo entregarse: cubre la API caída). Para un servidor apagado por
completo, usa un monitor externo sobre `https://tu-dominio.com/healthz`. Apagar los avisos: el
interruptor de la consola (o `PATCH /platform/infra/alerts {"enabled":false}`).

## 5. Pruebas

`apps/api/tests/modules/ai-alerts/infra-alerts.int.test.ts`, `apps/api/tests/db/infra-alerts.test.ts`,
`apps/api/tests/scripts/vigilar.test.ts`, `apps/web/tests/features/platform/infra-alerts-section.test.tsx`.
## 6. Limitaciones

Con la API caída no sale WhatsApp ni correo (ver `VIGILAR_AVISO_URL`). Un chequeo no medible se omite y
su aviso abierto se cierra a las 2 h. En un servidor compartido la memoria alta es normal: sube el umbral.
