# Secretos de infraestructura como secretos de Docker

> **En corto:** los secretos de infraestructura son archivos montados en `/run/secrets`, solo en los servicios que los usan; nunca variables visibles.
> **Diagrama:** [seguridad](../diagramas/seguridad.md)

Contraseñas de PostgreSQL, claves de cifrado y de sesión, tokens entre servicios, Redis, Evolution e
integraciones globales son **archivos** que Compose monta en `/run/secrets/<nombre>` solo en los
servicios que los necesitan; `docker inspect` muestra la ruta, nunca el valor. Controles ISO 27001
A.5.17, A.8.24 y OWASP ASVS 13.3. Relacionado: `docs/arquitectura/VARIABLES.md` §0 (qué variables
admiten `_FILE`), [ROTACION.md](ROTACION.md), [CONTROLES.md](CONTROLES.md) §9.2.

## 1. Cómo funciona

- **Patrón `NOMBRE_FILE`**: si existe `X_FILE=/ruta`, la aplicación lee el archivo (sin el salto de
  línea final) y ese valor **gana** sobre `X`. Si el archivo no se puede leer, el servicio no arranca y
  el error nombra la variable y la ruta (nunca el valor). Implementación: API, `media`, migrador y
  CLI en `apps/api/src/config/secret-files.ts` (`SECRET_ENV_NAMES`); IA en `apps/ai/app/config.py`.
- **Terceros**: PostgreSQL usa `POSTGRES_PASSWORD_FILE`; Redis lee `/run/secrets/redis_password` y escribe
  su ACL en tmpfs; `respaldos` usa `PGPASSWORD_FILE`; Evolution no admite `*_FILE`: su `entrypoint`
  exporta `AUTHENTICATION_API_KEY` y `DATABASE_CONNECTION_URI` desde los archivos.
- **Compose** (`infra/docker/compose.yaml`): `secrets:` con `file: ${SECRETS_DIR:-../../secrets}/<nombre>`;
  cada servicio declara solo los suyos. **No arranca sin la carpeta de secretos.** `compose.dev.yaml` y
  la pila E2E usan variables normales.
- **Permisos**: archivos `root:SECRETS_GID (10100)` modo `0440`, carpeta `0700`; los servicios lectores
  se suman al grupo con `group_add`. Con 0600 los contenedores no root no podrían leerlos.

## 2. Inventario (solo nombres)

URL completa = `postgres://<rol>:<contraseña>@db:5432/<base>` (la URL es el secreto).

| Secreto (`secrets/<nombre>`) | Obligatorio | Lo leen |
|---|---|---|
| `postgres_password` | sí | db, respaldos |
| `database_url`, `database_admin_url` | sí | api, migrate |
| `database_media_url` | sí | media, migrate |
| `database_owner_url`, `database_superuser_url` | sí | migrate |
| `redis_password` / `redis_url` | sí | redis / api |
| `better_auth_secret`, `app_encryption_key` | sí | api |
| `ai_internal_token` | sí | api, ai |
| `app_encryption_key_previous`, `better_auth_secret_previous` | no (rotación) | api |
| `api_service_key`, `google_api_key` | no | api, ai |
| `media_url_secret`, `meta_app_secret`, `instagram_app_secret`, `meta_webhook_verify_token`, `smtp_pass`, `captcha_secret_key` | no | api |
| `evolution_api_key` / `evolution_db_password` | con el perfil `evolution` | api+evolution / evolution+evolution-db |
| `searxng_secret` | no | searxng |
| `respaldo_ext_*` (claves de acceso, `crypt_password`, `crypt_salt`) | no | respaldo-externo |

Los opcionales existen siempre como archivo (vacío = no configurado). `media` solo recibe
`database_media_url`. Guarda `respaldo_ext_crypt_password` también FUERA del servidor.

## 3. Procedimiento en el servidor

```bash
cd /ruta/al/despliegue
npm run setup:env -- --produccion --dominio=tu-dominio.com   # .env de producción con secretos nuevos
sudo scripts/secretos-a-docker.sh --simular                  # qué escribiría (sin valores)
sudo scripts/secretos-a-docker.sh                            # crea secrets/ y comenta las líneas migradas
sudo scripts/secretos-a-docker.sh --verificar                # debe terminar en "verificación correcta"
docker compose -f infra/docker/compose.yaml up -d --build    # las imágenes deben entender *_FILE
docker compose -f infra/docker/compose.yaml ps               # todo healthy
```

Si ya hay un despliegue con secretos en los `.env`, haz antes un respaldo
(`docker compose -f infra/docker/compose.yaml exec respaldos respaldos ahora`); el script copia además
los `.env` a `secrets/.respaldos-env/<fecha>/`. Hay un corte de unos segundos. Cuando lleve días
estable, `--purgar-env` borra las líneas comentadas de los `.env`.

## 4. Qué hace el script y cómo volver atrás

`scripts/secretos-a-docker.sh` (`--simular`, `--verificar`, `--revertir`, `--purgar-env`; variables
`RAIZ`, `SECRETS_DIR`, `SECRETS_GID`, `SECRETOS_DUENO`, `PROYECTO`) nunca imprime valores. Exige los
obligatorios antes de escribir, respalda los `.env` si hay líneas activas, y una línea activa manda
sobre el archivo. `--verificar` informa archivos que faltan o sobran, permisos, líneas aún activas y
valores visibles en `docker inspect`.

Vuelta atrás: `sudo scripts/secretos-a-docker.sh --revertir` (restaura los `.env` del último
respaldo) y `docker compose -f infra/docker/compose.yaml up -d`. La carpeta `secrets/` se conserva.

## 5. Rotación de cada secreto

Un secreto de archivo se lee **al arrancar**: tras cambiarlo, `up -d --force-recreate <servicios>`.
`scripts/rotar-secretos.sh` escribe en los `.env` y, con `secrets/` presente, **se niega a correr**.
Para los que cifran datos sigue [ROTACION.md](ROTACION.md) escribiendo el archivo en vez del `.env`:
`printf '%s' "$(openssl rand -hex 32)" | sudo tee secrets/<nombre> >/dev/null` y
`sudo chown root:10100 … && sudo chmod 440 …`.

| Secreto | Cómo rotarlo | Se recrea |
|---|---|---|
| `postgres_password`, `database_*_url` | `ALTER ROLE <rol> PASSWORD …` en el contenedor `db` y escribir el archivo (y `database_superuser_url`) | api, media, respaldos; migrate en el siguiente `up` |
| `redis_password` y `redis_url` | Cambiar los dos archivos a la vez | redis y api |
| `ai_internal_token`, `api_service_key` | Un solo archivo (api e ia lo comparten) | api y ai |
| `app_encryption_key` | [ROTACION.md](ROTACION.md) §4 | api |
| `better_auth_secret` | [ROTACION.md](ROTACION.md) §5 (cierra sesiones) | api |
| `evolution_api_key` / `evolution_db_password` | Archivo nuevo (y `ALTER USER evolution` en `evolution-db`) | evolution, api |
| `respaldo_ext_*` | Token nuevo en el proveedor. No rotar `crypt_password`/`salt` a la ligera: deja ilegible lo subido ([RESPALDO-EXTERNO.md](RESPALDO-EXTERNO.md) §6) | respaldo-externo |
| Integraciones (`meta_*`, `smtp_pass`, `captcha_secret_key`, `media_url_secret`, `google_api_key`) | Emitir el nuevo en el proveedor y escribir el archivo (`media_url_secret` invalida las URL firmadas vigentes) | api (y ai) |

## 6. Qué no va en archivos

- **Credenciales por inmobiliaria** (Wasi, Notion, SMTP, canales) y **claves de proveedores de IA**:
  cifradas en la base con `APP_ENCRYPTION_KEY`, se gestionan en el panel.
- **Variables que llegan al navegador** (`VITE_*`, `PUBLIC_SITE_URL`, `*_SITE_KEY`): públicas.
- **Valores no secretos** (URLs sin contraseña, puertos, `POSTGRES_USER`/`POSTGRES_DB`,
  `COMPOSE_PROFILES`, `STRICT_SECRETS`): se quedan en el `.env`.
- **Sin cablear en `compose.yaml`** (el código ya admite `_FILE`): `STRIPE_*`, `TWILIO_AUTH_TOKEN`,
  `S3_*`, `WASI_TOKEN`, `NOTION_TOKEN`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`.
- **Límites**: quien sea root en el servidor puede leer los archivos; un proceso comprometido de la API
  puede leer los suyos. No reemplaza un KMS/Vault ni la **copia de `app_encryption_key` fuera del
  servidor** (sin ella lo cifrado en la base es irrecuperable).

## 7. Reto anti-bots: claves de Cloudflare Turnstile

En producción el reto es **obligatorio**: sin claves, la API rechaza «Publica con nosotros» (falla
cerrado, [CONTROLES.md](CONTROLES.md) §9.5).

1. **Widget** (Cloudflare → Turnstile): modo *Managed*, con los dominios de `PUBLIC_APP_URL` /
   `BETTER_AUTH_TRUSTED_ORIGINS` (la API compara el `hostname` del token). Da una clave del sitio
   (pública) y una secreta.
2. **Servidor**: en `apps/api/.env` pon `CAPTCHA_PROVIDER=turnstile` y `CAPTCHA_SITE_KEY=<clave>`; la
   secreta va como secreto de Docker:
   ```bash
   read -rs -p 'Clave secreta de Turnstile: ' CLAVE && echo
   printf '%s' "$CLAVE" | sudo tee secrets/captcha_secret_key >/dev/null && unset CLAVE
   sudo chown root:10100 secrets/captcha_secret_key && sudo chmod 440 secrets/captcha_secret_key
   docker compose -f infra/docker/compose.yaml up -d --force-recreate api web
   ```
   La CSP ya permite Turnstile; no pongas `CSP_FRAME_SRC='none'` en `infra/docker/.env`.
3. **Verificar**: `curl -fsS https://tu-dominio.com/api/auth/config` debe mostrar
   `"captcha":{"provider":"turnstile",…},"captchaRequired":true`. Sin token,
   `POST /api/public/portal/partner-requests` responde `400 CAPTCHA_FAILED`. Si sale
   `"captcha":null`, la API no ve claves válidas (las de prueba `1x000…` no cuentan en producción).

En desarrollo no hay reto sin claves; para verlo usa las de prueba de Turnstile
(`CAPTCHA_SITE_KEY=1x00000000000000000000AA`, `CAPTCHA_SECRET_KEY=1x0000000000000000000000000000000AA`).
Rotación: «Rotate secret» en Cloudflare, escribir el archivo y recrear `api`.
