# Respaldo externo: archivos y respaldos de la base fuera del servidor

> **En corto:** copia diaria, incremental y cifrada de archivos y volcados fuera del servidor (R2/B2).
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

El servicio `respaldo-externo` copia cada día los volcados de la base ([RESPALDOS.md](RESPALDOS.md)) y
los archivos subidos (volumen `storage`) a un almacenamiento S3 propio (Cloudflare R2, Backblaze B2…),
**incremental y cifrado del lado del cliente**. Controles ISO 27001 A.8.13 y A.8.24.

## 1. Qué hace

- **Herramienta**: rclone (`infra/docker/Dockerfile.respaldo-externo`) con backend `crypt`: contenido y
  nombres se cifran antes de salir; la contraseña nunca se sube.
- **Cuándo**: una copia al arrancar si nunca hubo una buena; luego una al día a `RESPALDO_EXT_HORA` UTC.
  Un fallo se reintenta a los 30 min. `rclone sync` solo sube lo nuevo o cambiado.
- **Qué sube**: `media/` (espejo de `storage`) y `base/` (volcados `.dump` y `.conteos`), ambos en `:ro`.
- **«Papelera»**: lo cambiado o borrado en origen va a `archivo-media/<fecha>/`; se purga a los
  `RESPALDO_EXT_RETENCION_DIAS` (30).
- **Frenos**: no sincroniza si el origen está vacío y el destino no; tope de 500 borrados por corrida;
  `rclone check` de los volcados subidos.
- **Estado**: volumen `respaldo_externo` (`registro.log`, `ultimo-ok`); lo leen `scripts/vigilar.sh` y
  el healthcheck.

Sin credenciales o sin contraseña de cifrado el servicio **no falla**: queda «sin configurar» y
`scripts/vigilar.sh` lo avisa ([ALERTAS-SERVIDOR.md](ALERTAS-SERVIDOR.md)). Sin contraseña de cifrado no
se sube nada.

## 2. Lo que debes crear (una sola vez)

1. **Bucket** privado en el proveedor (p. ej. Cloudflare R2).
2. **Token de lectura y escritura solo sobre ese bucket**: anota *Access Key ID*, *Secret Access Key* y
   el endpoint (`https://<ID-DE-CUENTA>.r2.cloudflarestorage.com`).
3. **Contraseña de cifrado** (`openssl rand -base64 36`) y, opcional, una «sal». **Guárdalas fuera del
   servidor**: sin ellas las copias no se descifran.

Backblaze B2 u otro S3: `RESPALDO_EXT_PROVEEDOR=Other`, `RESPALDO_EXT_ENDPOINT` y `RESPALDO_EXT_REGION`
propios, con una clave limitada al bucket.

## 3. Configuración y activación

No secretas (`infra/docker/.env`, ver `.env.example`): `RESPALDO_EXT_PROVEEDOR`, `RESPALDO_EXT_ENDPOINT`,
`RESPALDO_EXT_REGION`, `RESPALDO_EXT_BUCKET`, `RESPALDO_EXT_PREFIJO`, `RESPALDO_EXT_RETENCION_DIAS`,
`RESPALDO_EXT_HORA`, `RESPALDO_EXT_ANCHO_BANDA`. Secretos ([SECRETOS.md](SECRETOS.md)):
`respaldo_ext_access_key_id`, `respaldo_ext_secret_access_key`, `respaldo_ext_crypt_password`,
`respaldo_ext_crypt_salt` (opcional).

```bash
C="-f infra/docker/compose.yaml"
sudo scripts/secretos-a-docker.sh                      # crea los archivos vacíos (servicio «sin configurar»)
# escribir endpoint y bucket en infra/docker/.env y cada secreto con printf '%s' '<valor>' | sudo tee secrets/<nombre> >/dev/null
sudo scripts/secretos-a-docker.sh --verificar
docker compose $C up -d --build --force-recreate respaldo-externo
docker compose $C exec respaldo-externo respaldo-externo ahora      # primera copia (completa)
docker compose $C exec respaldo-externo respaldo-externo probar     # baja y compara
```

## 4. Comandos

`docker compose $C exec respaldo-externo respaldo-externo <orden>`: `estado` (`estado=configurado …` o
`sin-configurar`, lo lee `vigilar.sh`), `ahora`, `listar`, `probar` (baja todo a un temporal, compara con
`rclone check` y valida el último volcado con `pg_restore --list`; hacerlo al mes), `restaurar <carpeta>`
y `rclone <args>` (`CIF:` = destino descifrado, `EXT:` = crudo).

**Desastre (servidor perdido)**: en uno nuevo con Docker, clonar el repo, crear los secretos
`respaldo_ext_*` y las variables de bucket, `up -d --build respaldo-externo` y
`exec respaldo-externo respaldo-externo restaurar /estado/restaurado`. Archivos subidos → volumen
`storage`; volcado → [RESPALDOS.md](RESPALDOS.md) §3.

Prueba local con MinIO: `infra/docker/respaldo-externo/probar-local.sh`.

## 5. Riesgos y límites

La copia es diaria (RPO ≤ 24 h); lo escrito durante la copia entra en la siguiente.

## 6. Contraseña de cifrado

Es la llave de todo: si se pierde, las copias son inservibles. No hay rotación sencilla: cambiarla
implica subir todo a un `RESPALDO_EXT_PREFIJO` nuevo y borrar el viejo cuando el nuevo esté verificado.
Un compromiso del servidor expone las claves del bucket: limita el token al bucket y activa el control
de versiones para que los borrados maliciosos no sean definitivos.
