# Rotación de secretos del servidor

> **En corto:** rotar los secretos del servidor sin perder datos (re-cifrado y ventana de sesiones).
> **Diagrama:** [seguridad](../diagramas/seguridad.md)

`scripts/rotar-secretos.sh` y esta guía rotan los secretos **sin perder datos**.

> **Secretos de Docker.** Con la carpeta `secrets/` ([SECRETOS.md](SECRETOS.md)) el valor vigente es el
> archivo, que gana sobre el `.env`, y el script se niega a correr. Ver [SECRETOS.md](SECRETOS.md) §5
> para sustituir cada «escribir en el `.env`».

## 1. Qué se rota y qué depende de cada secreto

| Secreto | Dónde vive | Qué protege | Al rotarlo |
| --- | --- | --- | --- |
| Contraseñas del superusuario, `inmo_owner`, `app_user`, `app_admin`, `app_media` | `infra/docker/.env` (y URL de `apps/api/.env`) | PostgreSQL | `ALTER ROLE` en el contenedor `db`; se recrean `api`, `media`, `respaldos` |
| `AI_INTERNAL_TOKEN` (y `API_SERVICE_KEY`) | `apps/api/.env` **y** `apps/ai/.env` | API ↔ IA | Se recrean `ai` y `api` a la vez |
| `APP_ENCRYPTION_KEY` | `apps/api/.env` | Credenciales cifradas (AES-256-GCM): integraciones, secretos de webhooks, canales; tokens de turno del Empleado IA | La actual pasa a `APP_ENCRYPTION_KEY_PREVIOUS` (solo descifra), se re-cifra todo y se retira la anterior |
| `BETTER_AUTH_SECRET` | `apps/api/.env` | Cookies de sesión, TOTP de la 2FA, HMAC de códigos de recuperación, verificación de correo y (sin `MEDIA_URL_SECRET`) URL de `/media` | §5: se re-cifran los TOTP y **se cierran todas las sesiones** |

No se tocan contraseñas de usuarios, API keys ni tokens de restablecimiento (no usan secreto del servidor).

## 2. Herramientas

- `scripts/rotar-secretos.sh` (en el servidor): orquesta cada paso; `--simular` dice lo que haría.
  Nunca imprime secretos; genera hex de 64 caracteres. Variables: `RAIZ`, `COMPOSE_ARGS`,
  `OMITIR_ILEGIBLES=1`, `VENTANA_AUTH_DIAS`, `FORZAR_CIERRE=1`.
- `node dist/rotar-secretos.mjs` (`apps/api/src/cli/rotar-secretos.ts`): `estado`, `recifrar-datos`,
  `recifrar-2fa`. Sin `--aplicar` solo informa; con él escribe en **una** transacción. Si un dato no se
  descifra, no cambia nada y sale con código 1, salvo `--omitir-ilegibles`.

## 3. Procedimiento en el servidor

Avisa a los usuarios: **todos deberán iniciar sesión de nuevo**.
```bash
cd /ruta/al/despliegue
scripts/rotar-secretos.sh --simular todo           # ensayo sin cambios
scripts/rotar-secretos.sh respaldo                 # volcado + .env en .cache/respaldos/ (600)
docker compose -f infra/docker/compose.yaml run --rm --no-deps -T api node dist/rotar-secretos.mjs estado
OMITIR_ILEGIBLES=1 scripts/rotar-secretos.sh bd ia cifrado cifrado-cerrar auth verificar
# comprobar /api/health, iniciar sesión y scripts/vigilar.sh; luego borrar .cache/respaldos/antes-rotacion-* y env-*
```

Cada paso verifica la API y se detiene si algo falla. Al vencer la ventana de §5.1:
`scripts/rotar-secretos.sh auth-cerrar` (`FORZAR_CIERRE=1` lo cierra antes).

## 4. Re-cifrado de las credenciales (`APP_ENCRYPTION_KEY`)

1. `cifrado` comprueba que hoy todo se lee.
2. Mueve la clave actual a `APP_ENCRYPTION_KEY_PREVIOUS`, escribe la nueva y recrea la API: escribe con
   la nueva y lee con las dos (`lib/crypto.ts`, `kid` en cada dato).
3. `recifrar-datos --aplicar` re-cifra todo con `kid` anterior, con su mismo AAD
   (`<tenant>:integration:<tipo>`, `<tenant>:webhook_endpoint:<id>`, `<tenant>:whatsapp:<id>`).
4. `cifrado-cerrar` comprueba `0 con una anterior` y retira la anterior.

`--omitir-ilegibles` deja intactos los datos ilegibles con cualquier clave (p. ej. `seed-inutilizable`).

## 5. `BETTER_AUTH_SECRET`: impacto exacto y estrategia

La aplicación usa `env.BETTER_AUTH_SECRET` directamente (códigos de recuperación, verificación de
correo, `/media`): el viejo no se deja vigente salvo para los códigos de recuperación (§5.1).

| Qué | Después de rotar | Acción |
| --- | --- | --- |
| Secreto TOTP (`auth.two_factor.secret`) | Sigue funcionando | `recifrar-2fa --aplicar` lo descifra con `BETTER_AUTH_SECRET_PREVIOUS` y lo cifra con el nuevo, ANTES de recrear la API |
| Sesiones y «confiar en este dispositivo» | Cerradas | Cada usuario inicia sesión |
| Códigos de recuperación (`h1:` = HMAC-SHA-256) | Valen solo durante la ventana (§5.1) | Regenerarlos en Configuración › Seguridad |
| Verificación de correo pendiente y URL firmadas de `/media` | Inválidas a propósito | Pedir otro enlace; la web re-pide las URL |
| Restablecer contraseña e invitaciones | Siguen valiendo | Ninguna |

Si el re-cifrado de la 2FA falla, el script restaura el secreto anterior y se detiene. Si los TOTP
salieron en un volcado, los usuarios deben **desactivar y reactivar** la 2FA.

### 5.1 Ventana para los códigos de recuperación (`BETTER_AUTH_SECRET_PREVIOUS`)

Variables de `apps/api/.env`:

- `BETTER_AUTH_SECRET_PREVIOUS`: secreto(s) anteriores, separados por comas.
- `BETTER_AUTH_SECRET_PREVIOUS_UNTIL`: fin de la ventana, ISO 8601 con zona. **Obligatoria** si hay
  secreto anterior y como mucho 30 días adelante; si no, la API no arranca. Pasada, se ignora el anterior.

Durante la ventana, al verificar un código (`/auth/two-factor/verify-backup-code`) la API calcula su
HMAC con cada secreto anterior; si coincide, lo re-guarda con el actual (`auth/two-factor.ts`,
`upgradeLegacyBackupCode`). Los demás códigos siguen con el hash anterior hasta cerrar la ventana o
regenerarlos. Prueba: `tests/auth/backup-codes-rotation.int.test.ts`.

El secreto anterior **solo** sirve para esto; no se acepta para verificación de correo, URL firmadas de
`/media` ni sesiones (permitiría suplantar o firmar archivos privados).

`rotar-secretos.sh auth` escribe las dos variables juntas (fin = ahora + `VENTANA_AUTH_DIAS`, 14 por
defecto, UTC); `auth-cerrar` las comenta y recrea la API.

## 6. Vuelta atrás

Clave de cifrado: la vieja en `APP_ENCRYPTION_KEY` y la nueva en `APP_ENCRYPTION_KEY_PREVIOUS`; recrear la
API. Contraseñas de la base: `ALTER ROLE` con los valores del respaldo. Peor caso: restaurar
`antes-rotacion-*.sql.gz` y los `.env` del respaldo.

## 7. Qué comprueba una rotación correcta

La sesión anterior ya no vale; el login acepta el TOTP de siempre; SMTP y webhooks se leen; las
contraseñas viejas de la base se rechazan; `estado` muestra `0 con una anterior · 0 ilegibles`.

## 8. Después de rotar: modo estricto (`STRICT_SECRETS`)

Reglas de producción **apagadas por defecto**; se encienden al final, con la API sana. Si no se
cumplen, el servicio no arranca y el error nombra la variable, nunca el valor.

| Servicio | Regla |
| --- | --- |
| API (`apps/api/src/config/strict-secrets.ts`) | `RATE_LIMIT_ENABLED` no `false`; `BETTER_AUTH_SECRET`, `APP_ENCRYPTION_KEY`, `AI_INTERNAL_TOKEN` y (si existen) `API_SERVICE_KEY`, `MEDIA_URL_SECRET`: 32+ caracteres y 12+ distintos; contraseñas de `DATABASE_URL` y `DATABASE_ADMIN_URL` de 16+; ningún par repetido ni con SHA-256 en `RETIRED_SECRET_HASHES` |
| IA (`apps/ai/app/config.py`) | `AI_INTERNAL_TOKEN` de 32+ caracteres y 12+ distintos, distinto de `API_SERVICE_KEY` |

1. Calcula la huella de cada secreto **retirado** (del respaldo de §3):
   ` printf '%s' "<valor>" | sha256sum | cut -d' ' -f1` (espacio delante para no dejarlo en el historial)
   y ponlas separadas por comas en `RETIRED_SECRET_HASHES`.
2. `apps/api/.env`: `STRICT_SECRETS=true` y `RETIRED_SECRET_HASHES=<huellas>`; `apps/ai/.env`:
   `STRICT_SECRETS=true`.
3. `up -d --no-deps api ai` y revisar `docker compose logs api ai` y `/api/health`.
Vuelta atrás: `STRICT_SECRETS=false` y recrear.
