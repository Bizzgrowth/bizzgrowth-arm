# Carga masiva y medición

Herramientas para medir la API y PostgreSQL con volúmenes grandes. Resultados y decisiones en
`docs/arquitectura/ESCALA.md`.

## 1. Generar la base de carga

```bash
npx tsx scripts/carga/generar.ts                # volumen completo (~8 min, ~4,6 GB)
npx tsx scripts/carga/generar.ts --escala=0.05  # prueba rápida (5 %, ~30 s)
```

- Crea (o **recrea**: la borra si existe) la base **aparte** `inmobiliaria_carga` en el Postgres de
  desarrollo (`127.0.0.1:5440`). Nunca toca `inmobiliaria`. Otro nombre: `CARGA_DATABASE_NAME`
  (debe terminar en `_carga`).
- Toma las URLs de `apps/api/.env` (`DATABASE_SUPERUSER_URL`, `DATABASE_URL`,
  `DATABASE_ADMIN_URL`, `DATABASE_OWNER_URL`) y aplica el migrador completo (bootstrap +
  migraciones, como en producción).
- Llena con `generate_series` (`sql/00…99`): superusuario con `session_replication_role =
  replica` (sin triggers ni RLS durante la carga; los contadores de códigos se recalculan al final)
  y `VACUUM ANALYZE` al terminar.
- **Determinista**: ids `md5(tipo:índice)` y valores con `hashint8(índice)`; misma escala = mismas
  filas. Solo las fechas se reparten alrededor del día en que se genera (para que "hoy", "esta
  semana" y "últimos 30 días" tengan datos).

Volumen a escala 1 (200 inmobiliarias; la 1, `carga-001`, es la grande):

| Tabla | Total | Inmobiliaria grande |
|---|---:|---:|
| properties | 300 000 | 50 000 |
| property_media (fotos procesadas) | ~285 000 | ~47 500 |
| owners | 150 000 | 25 000 |
| leads / conversations | 1 000 000 | 170 000 |
| messages | 3 000 000 (100 conversaciones de 1 000) | ~590 000 |
| appointments | 200 000 | 34 000 |
| escalations | 100 000 | 17 000 |
| audit_log (3 años) | 2 000 000 | 340 000 |
| outbox_events / inbound_dedup / monitor_process_logs | 1 000 000 c/u | 170 000 c/u |
| lead_property_views | 1 000 000 | 170 000 |
| consent_records | 500 000 | 85 000 |
| notification_logs | 200 000 | 34 000 |
| lead_memory / data_subject_requests / lead_close_suggestions | 200 000 / 20 000 / 20 000 | proporcional |

Usuarios: `u1@carga-001.test` (admin), 40 usuarios en la grande y 4 en cada una de las demás
(no tienen contraseña: la base es solo para medir).

## 2. Medir

```bash
npx tsx scripts/carga/medir.ts --etiqueta=antes            # todos los casos
npx tsx scripts/carga/medir.ts --etiqueta=prueba --solo=leads --repeticiones=3
```

Cada caso llama al **mismo servicio** que la ruta HTTP (las consultas son exactamente las de la
API), mide la mediana de N corridas tras un calentamiento y repite cada consulta capturada con
`EXPLAIN (ANALYZE, BUFFERS)` en el mismo contexto (`app_user` + GUC del tenant con RLS, o
`SET LOCAL ROLE app_public` en el portal). Salida: tabla en consola y `.cache/carga/<etiqueta>.json`
(planes completos) + `.md` (`.cache/` no se versiona).

Búsquedas de texto: varios términos por listado (raros, comunes, con tildes, teléfono,
código, sin resultados), N corridas cada uno, p50/p95 de todas las muestras del listado:

```bash
npx tsx scripts/carga/medir-busquedas.ts --etiqueta=antes [--solo=leads] [--repeticiones=5]
```

Salida: `.cache/carga/busquedas-<etiqueta>.{json,md}` (con el EXPLAIN del primer término).

Para medir una migración nueva sobre la base ya cargada (sin regenerar):

```bash
cd apps/api && DATABASE_OWNER_URL=…/inmobiliaria_carga npm run db:migrate   # o el runner con las 4 URLs
```

## 3. Borrar

```bash
psql "$DATABASE_SUPERUSER_URL" -c 'DROP DATABASE IF EXISTS inmobiliaria_carga WITH (FORCE)'
```

(La URL del superusuario está en `apps/api/.env`.) Borrarla libera todo su espacio en disco.

## 4. Pruebas de carga HTTP con k6

Guía de dimensionamiento: `docs/arquitectura/ESCALA.md`. Todo en `k6/`, por Docker (imagen oficial
`grafana/k6`, nada instalado en el sistema) y SOLO contra un stack de producción **local y aislado**
(proyecto `inmo-carga`, web en `127.0.0.1:18190`, base en `127.0.0.1:15446`), nunca un servidor.

```bash
scripts/carga/k6/stack.sh entorno        # .cache/carga-k6/.env con secretos nuevos (no versionado)
scripts/carga/k6/stack.sh base           # solo la base (límites del VPS: compose.carga.yaml)
scripts/carga/k6/stack.sh datos 0.5      # generar.ts a escala 0.5 + contraseñas, canales y fotos
scripts/carga/k6/stack.sh subir          # migrate + api + ai (+ latencia simulada) + web + Evolution simulado
scripts/carga/k6/stack.sh correr portal  base-50 VUS=50          # visitantes del portal
scripts/carga/k6/stack.sh correr panel   base-20 VUS=20          # asesores en el panel
scripts/carga/k6/stack.sh correr whatsapp base RITMO=0.5 PICO=6  # webhooks con ráfaga
scripts/carga/k6/stack.sh correr quiebre base HASTA=300          # rampa hasta el quiebre
scripts/carga/k6/stack.sh bajar          # baja el stack y borra SOLO los volúmenes inmo-carga_*
```

- `compose.carga.yaml` se suma a `infra/docker/compose.yaml`: mismos límites de memoria que
  producción y las 4 vCPU del VPS repartidas (db 1,5 · api 1,5 · web 0,5 · ai 0,5); sin mapa,
  Photon, media ni respaldos. `pg_stat_statements` encendido para ver qué consultas pesan.
- IA sin coste: el agente simulado (`AI_FAKE_MODE`) detrás de `ia-con-latencia.mjs`, que añade la
  latencia de un modelo real (`LATENCIA_IA_MS`, 2,5 s ± 40 %). WhatsApp: `evolution-simulado.mjs`
  responde como Evolution y mide la latencia webhook → respuesta del Empleado IA (`bot.json`).
- Cada visitante usa su propia IP del rango de pruebas 198.18.0.0/15 en `X-Forwarded-For` (Caddy
  la acepta de la red de Docker), así el limitador por IP cuenta como en producción. Los webhooks
  van sin ella (todos desde la misma IP, como un único servidor de Evolution).
- Salida por corrida en `.cache/carga-k6/resultados/<escenario>-<etiqueta>/`: `resumen.md`
  (p50/p95/p99 y errores por petición), `series.md` (por ventana de 15 s: RPS, latencia, CPU/RAM
  por contenedor y conexiones; `analizar.mjs`), CSV de `docker stats`, conexiones y colas.
- Protección de la máquina: no arranca con menos de 5 GB de RAM libre (`MIN_RAM_LIBRE_GB`), k6
  limitado a 2 CPU y 1 GB, y un candado impide dos corridas a la vez.
