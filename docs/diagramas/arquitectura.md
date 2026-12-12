# Arquitectura · contenedores y servicios

Vista C4 de nivel contenedores del despliegue real (`infra/docker/compose.yaml`).
El servicio `proxy` (Caddy) publica 80 y 443 y obtiene el certificado del dominio; `web` (Caddy) solo
publica un puerto en `127.0.0.1`, para pruebas locales o para un proxy propio. La base, la IA, la transcripción y `media` viven en la red `privada`, que no tiene
salida a Internet. Los trabajos en segundo plano (pg-boss: cola, cron y outbox) corren dentro del
proceso de la `api`, y `media` es un worker aparte que procesa los archivos no confiables.

```mermaid
flowchart LR
  subgraph personas["Personas"]
    cliente["Cliente<br/>WhatsApp · Instagram · Messenger · portal"]
    equipo["Equipo del negocio<br/>panel web + copiloto por WhatsApp"]
    soporte["Plataforma / soporte<br/>consola /plataforma"]
  end

  subgraph externos["Servicios externos"]
    meta["Meta Cloud API<br/>WhatsApp oficial · Instagram · Messenger"]
    llm["Proveedores de IA<br/>Gemini · DeepSeek · OpenAI · Anthropic"]
    eleven["ElevenLabs<br/>texto a voz"]
    smtp["Correo SMTP"]
    s3["Almacenamiento S3 externo<br/>R2 / B2, cifrado"]
    sync["Wasi · Notion"]
  end

  subgraph vps["Servidor (Docker Compose)"]
    proxy["proxy · Caddy<br/>TLS y dominio"]
    web["web · Caddy<br/>SPA React, media pública, proxy /api"]
    api["api · Node 24 + Hono<br/>REST /v1, webhooks, SSE,<br/>pg-boss: cola + cron + outbox"]
    media["media<br/>ffmpeg + libvips"]
    ai["ai · FastAPI sin estado<br/>Empleado IA, copiloto, RAG, visión"]
    stt["stt · faster-whisper<br/>transcripción propia"]
    db[("db · PostgreSQL 18<br/>+ pgvector + RLS<br/>esquema pgboss")]
    redis[("redis<br/>limitador y bloqueos")]
    storage[("volumen storage<br/>fotos, videos, audios")]
    evo["evolution<br/>WhatsApp por QR"]
    evodb[("evolution-db")]
    respaldos["respaldos<br/>pg_dump diario"]
    rext["respaldo-externo<br/>rclone cifrado"]
    mapa["mapa · teselas · photon<br/>mapa propio de Colombia"]
  end

  cliente --> proxy
  equipo --> proxy
  soporte --> proxy
  proxy --> web
  web -->|"/api/*"| api
  web --> mapa
  web -. lee .-> storage

  cliente <-->|"WhatsApp QR"| evo
  evo <-->|"webhook interno"| api
  evo --- evodb
  meta <-->|"webhook firmado"| api

  api --> db
  api --> redis
  api --> storage
  api -->|"X-Internal-Token"| ai
  ai -->|"herramientas /internal/bot/*"| api
  ai --> stt
  ai --> llm
  api --> eleven
  api --> smtp
  api --> sync
  api --> mapa

  media --> db
  media --> storage
  respaldos --> db
  rext -. copia .-> storage
  rext --> s3
```

| Contenedor | Código | Red |
|---|---|---|
| `web` | `apps/web` + `infra/docker/Caddyfile` | `frontend` |
| `api` | `apps/api/src` (jobs en `src/jobs`, arranque en `src/index.ts`) | `privada`, `frontend`, `evolucion-api` |
| `media` | `apps/api/src/media-worker` (imagen `Dockerfile.media`) | `privada` |
| `ai` | `apps/ai` (`app/routes`, `agent/`, `tools/gateway.py`) | `privada`, `salida` |
| `stt` | `apps/stt` | `privada` |
| `db` | `apps/api/src/db` (esquema, migraciones, roles) | `privada` |
| `respaldos` / `respaldo-externo` | `infra/docker/respaldos`, `infra/docker/respaldo-externo` | `privada` / `salida` |
| `evolution` | imagen `evoapicloud/evolution-api` (perfil `evolution`) | `evolucion-api`, `evolucion`, `salida` |

Más detalle: [ESTRUCTURA](../arquitectura/ESTRUCTURA.md) · [INTEGRACIONES](../arquitectura/INTEGRACIONES.md) ·
[MULTIMEDIA](../arquitectura/MULTIMEDIA.md) · [SECRETOS](../seguridad/SECRETOS.md) ·
[RESPALDOS](../seguridad/RESPALDOS.md).
