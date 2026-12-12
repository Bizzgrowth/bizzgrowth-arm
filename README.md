<div align="center">

# Bizzgrowth ARM

**CRM inmobiliario de código abierto: portal público, panel de gestión y un Empleado IA que atiende por WhatsApp.**

Publica tus inmuebles, atiende a cada interesado en segundos por WhatsApp, agenda visitas sin choques
y deja que tu equipo consulte y cambie la plataforma escribiendo o hablando.

![Node 24](https://img.shields.io/badge/Node-24-339933?logo=node.js&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Python 3.13](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)
![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18%20%2B%20pgvector-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Licencia Apache 2.0](https://img.shields.io/badge/licencia-Apache%202.0-blue)

[Instalación rápida](#instalación-rápida-desarrollo) · [Despliegue](#despliegue-en-tu-servidor) · [Documentación](docs/README.md) · [Diagramas](docs/diagramas/)

</div>

---

## Qué es

Bizzgrowth ARM reúne en un solo sistema lo que una inmobiliaria necesita para vender y arrendar:

- un **portal público** con el catálogo de propiedades activas (ficha con galería, mapa propio y botón a WhatsApp);
- un **panel de gestión** para propiedades, leads, citas, propietarios, escalaciones, monitor y configuración;
- un **Empleado IA** que atiende a los clientes por WhatsApp (texto, audios y fotos), asesora con datos reales,
  califica leads y agenda visitas, y un **Copiloto** con el que el equipo consulta y cambia datos desde el chat.

Es multi-inmobiliaria (cada una ve solo lo suyo, con aislamiento por fila en PostgreSQL) y está pensado para
Latinoamérica (Colombia por defecto: pesos, horarios y normas de datos personales).

## Capturas

| Portal público | Ficha del inmueble |
|---|---|
| ![Portal público](docs/assets/readme/portal.webp) | ![Ficha del inmueble](docs/assets/readme/ficha.webp) |
| **Panel** | **Bandeja omnicanal** |
| ![Dashboard del panel](docs/assets/readme/dashboard.webp) | ![Bandeja de conversaciones](docs/assets/readme/bandeja.webp) |
| **Empleado IA configurable** | **Agenda** |
| ![Flujo editable del Empleado IA](docs/assets/readme/empleado-ia.webp) | ![Agenda de visitas](docs/assets/readme/agenda.webp) |

<sub>Datos de ejemplo de `npm run dev:seed`.</sub>

## Funciones principales

| | |
|---|---|
| **Portal público** | Catálogo con solo lo activo, filtros, ficha con galería y video, mapa propio (OpenStreetMap), guardados y «Agendar visita por WhatsApp». |
| **Panel** | Propiedades (importación CSV/Excel), leads, agenda y citas, propietarios, escalaciones, dashboard, equipo y roles, auditoría. |
| **Empleado IA** | Entiende texto, audios y fotos; busca en el catálogo, envía fotos y videos, agenda y reprograma, y escala a una persona cuando corresponde. |
| **Copiloto del equipo** | En grupo o chat directo, por texto o voz: «¿qué citas hay mañana?». Los cambios piden confirmación de quien los pidió y quedan auditados. |
| **Bandeja omnicanal** | WhatsApp por **código QR** (Evolution API incluido) o por la **API oficial de Meta**, más Instagram y Messenger, en una sola vista con la traza de cada respuesta de la IA. |
| **Conocimiento (RAG)** | Sube PDF o textos y elige cuáles usa la IA (búsqueda vectorial con pgvector). |
| **Agenda y avisos** | Sin choques entre asesor, inmueble y propietario; confirmaciones, recordatorios en horario legal y avisos al equipo. |
| **Configurable sin programar** | Reglas, tono, agenda, mensajes y menús del Empleado IA en nodos editables, con vista previa y publicación en caliente. |
| **IA con el proveedor que elijas** | DeepSeek, OpenAI, Anthropic o Gemini, con cadena de respaldo, gasto por modelo y avisos de falla; todo desde el panel. |
| **Seguridad** | RLS en PostgreSQL, permisos por rol iguales en panel, WhatsApp y API, 2FA, auditoría, secretos como archivos de Docker, respaldos cifrados. |

## Arquitectura

```mermaid
flowchart LR
  cliente["Cliente<br/>WhatsApp · Instagram · Messenger"] --> canal["Canal<br/>Evolution (QR) · Meta Cloud API"]
  equipo["Equipo<br/>panel · copiloto"] --> canal
  equipo --> web["Panel y portal<br/>React 19 + Caddy"]
  canal --> api["API<br/>Hono · pg-boss"]
  web --> api
  api <--> ia["Servicio de IA<br/>FastAPI sin estado"]
  ia --> llm["DeepSeek · OpenAI ·<br/>Anthropic · Gemini"]
  ia --> stt["Transcripción propia<br/>faster-whisper"]
  api --> db[("PostgreSQL 18<br/>pgvector + RLS")]
  api --> media["Medios<br/>ffmpeg · libvips"]
```

La IA nunca toca la base de datos: pide herramientas que la API valida con el negocio, el permiso y el
esquema. Más diagramas (flujos, procesos, secuencias, estados, datos y seguridad) en [`docs/diagramas/`](docs/diagramas/).

**Stack:** React 19 + Vite + TanStack + Tailwind 4 · Node 24 + Hono + Drizzle + Zod + Better Auth + pg-boss ·
Python 3.13 + FastAPI (IA y transcripción) · PostgreSQL 18 + pgvector · Redis · Caddy · Docker Compose.

## Instalación rápida (desarrollo)

Requisitos: Docker con Compose v2 y Node 24 o superior (solo para generar los `.env`).

```bash
git clone https://github.com/Bizzgrowth/bizzgrowth-arm.git
cd bizzgrowth-arm
npm run setup:env                                          # crea los .env con secretos aleatorios
docker compose -f infra/docker/compose.dev.yaml up -d --build
npm run dev:seed                                           # datos de ejemplo
```

La primera vez tarda varios minutos (descarga imágenes e instala dependencias). Luego abre:

- Web: http://localhost:5180 · API: http://localhost:4100/health · correos de prueba (Mailpit): http://localhost:8026
- Usuario demo: `admin@andina-propiedades.test` / `Admin123!Dev` (más usuarios en `apps/api/src/db/seed/README.md`).

Con IA real en desarrollo: hazte superadministrador
(`docker compose -f infra/docker/compose.dev.yaml run --rm --no-deps migrate npm run -s plataforma:admin -- --email admin@andina-propiedades.test`),
activa la verificación en dos pasos y pon la clave en la consola (`/plataforma/ia`). Sin
clave, pon `AI_FAKE_MODE=true` en `apps/ai/.env` (y `docker compose -f infra/docker/compose.dev.yaml up -d ai`):
el Empleado IA responde en modo simulado con datos reales del catálogo, útil para probar el flujo completo.

> **Ojo:** los datos de ejemplo traen celulares inventados que podrían pertenecer a alguien. No conectes una línea
> real de WhatsApp sobre esa base (los recordatorios y avisos saldrían a esos números): usa una base limpia.

Comandos útiles: `npm run dev:refresh` (tras cambiar dependencias o migraciones), `npm run dev:down` (detener),
`npm run dev:demo-videos` (videos de ejemplo en las propiedades demo).

## Despliegue en tu servidor

Necesitas un servidor Linux con Docker y Compose v2 (recomendado: 4 vCPU y 8 GB de RAM o más), un dominio con un
registro A hacia la IP del servidor y los puertos 80 y 443 libres. Ningún servicio de terceros es obligatorio.

```bash
git clone https://github.com/Bizzgrowth/bizzgrowth-arm.git
cd bizzgrowth-arm
npm run setup:env -- --produccion --dominio=arm.tu-dominio.com   # .env + secretos aleatorios
sudo scripts/secretos-a-docker.sh                                # pasa los secretos a archivos de Docker (secrets/)
docker compose -f infra/docker/compose.yaml up -d --build
```

El servicio `proxy` (Caddy) obtiene el certificado HTTPS solo. Abre `https://arm.tu-dominio.com` cuando todos los
servicios estén sanos (`docker compose -f infra/docker/compose.yaml ps`). Cosas a saber:

- **Datos legales:** configura los datos de tu empresa (`LEGAL_*` en `apps/api/.env`, ver `docs/arquitectura/VARIABLES.md`) y
  revisa los textos legales con tu abogado; mientras tanto las páginas muestran «[Por completar]» y la nota de plantilla.
- Si ya tienes otro proxy, apúntalo a `127.0.0.1:8090` (`WEB_PORT`) y no uses el servicio `proxy`.
- El mapa propio de Colombia (teselas y buscador) se genera solo en segundo plano la primera vez (descarga varios GB).
- Respaldos de la base: diarios y automáticos (`docs/seguridad/RESPALDOS.md`); copia cifrada fuera del servidor,
  opcional (`docs/seguridad/RESPALDO-EXTERNO.md`). Vigilancia y avisos: `scripts/vigilar.sh` (`docs/seguridad/ALERTAS-SERVIDOR.md`).
- Actualizar: `git pull && docker compose -f infra/docker/compose.yaml up -d --build`.

### Crear el primer superadministrador

En producción no hay datos de ejemplo ni registro público. Crea la primera inmobiliaria y su administrador con un
solo comando (te muestra una contraseña temporal; cámbiala al entrar):

```bash
docker compose -f infra/docker/compose.yaml run --rm migrate node dist/platform-admin.mjs \
  --crear --email tu@correo.com --nombre "Tu Nombre" --inmobiliaria "Mi Inmobiliaria"
```

Entra en `https://arm.tu-dominio.com/login`, activa la verificación en dos pasos (obligatoria para la consola) y abre
`/plataforma` para crear más inmobiliarias. Para enviar correos (invitaciones, recuperar contraseña) define `SMTP_*`
en `apps/api/.env` (ver `docs/arquitectura/VARIABLES.md`).

### Clave del proveedor de IA

La IA se configura **en el panel**, no en archivos: como superadministrador abre `/plataforma/ia`, elige el
proveedor (DeepSeek, OpenAI, Anthropic o Gemini), pega su clave (se valida en vivo y se guarda cifrada), elige el
modelo y arma la cadena de respaldo. Sin clave el Empleado IA no responde; el proveedor `bridge` solo funciona en
desarrollo. Detalle: [`docs/arquitectura/IA-PROVEEDORES.md`](docs/arquitectura/IA-PROVEEDORES.md).

### Conectar WhatsApp

- **Por QR (Evolution API incluido):** el despliegue de producción ya lo activa (`COMPOSE_PROFILES=evolution`). En el
  panel, **Canales** → agregar línea de WhatsApp por QR → escanea el código desde WhatsApp › Dispositivos vinculados.
  En desarrollo: `docker compose -f infra/docker/compose.dev.yaml --profile evolution up -d` (pasos en
  `infra/docker/.env.example`). Usa Evolution API oficial (`evoapicloud/evolution-api`).
- **API oficial de Meta (WhatsApp Cloud):** crea la app en Meta for Developers y define `META_APP_ID`,
  `META_APP_SECRET`, `META_WA_CONFIG_ID` y `META_WEBHOOK_VERIFY_TOKEN` (ya generado por `setup:env`) en
  `apps/api/.env`; registra el webhook `https://arm.tu-dominio.com/api/webhooks/whatsapp/...` que muestra el panel y
  conecta la línea desde **Canales**. Guía: [`docs/arquitectura/CANALES-Y-BANDEJA.md`](docs/arquitectura/CANALES-Y-BANDEJA.md).

## Estructura del monorepo

```
apps/
  web/        SPA React 19 (panel y portal público)
  api/        API Node 24 + Hono + Drizzle; jobs (pg-boss) y servicio `media`
  ai/         Servicio de IA (Python, FastAPI): agente, extracción, embeddings
  stt/        Transcripción de notas de voz (faster-whisper)
  e2e/        Pruebas de extremo a extremo (Playwright)
packages/
  contracts/  Esquemas Zod compartidos y matriz de permisos
infra/docker/ Dockerfiles, Caddyfile, compose.dev.yaml, compose.yaml, mapa, respaldos
scripts/      setup-env, secretos, rotación, vigilancia, auditoría, pruebas de carga
docs/         Documentación (índice en docs/README.md)
```

## Pruebas

```bash
npm run test:afectado   # solo las pruebas de lo que cambiaste
npm run gate:static     # estructura, Biome, tipos y ruff
npm run gate:test       # todas las pruebas (API, web, contratos, IA, STT)
npm run e2e             # extremo a extremo con Playwright (stack aislado)
```

Las pruebas de la API usan PostgreSQL de desarrollo; cómo prepararlas y correrlas por archivo:
[`docs/proceso/PRUEBAS.md`](docs/proceso/PRUEBAS.md). La CI de GitHub corre lint, tipos y pruebas sin secretos.

## Contribuir

Lee [`CONTRIBUTING.md`](CONTRIBUTING.md) (convenciones y cómo proponer cambios). Para reportar una vulnerabilidad,
usa los avisos de seguridad privados de GitHub: [`SECURITY.md`](SECURITY.md).

## Licencia

Apache License 2.0, por Bizzgrowth. Ver [`LICENSE`](LICENSE) y [`NOTICE`](NOTICE) (software de terceros incluido).
