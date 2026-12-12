# Respaldos de la base y cómo restaurar

> **En corto:** volcado diario verificado de la base (7 diarios + 4 semanales) y cómo restaurar.
> **Diagrama:** [arquitectura](../diagramas/arquitectura.md)

El servicio `respaldos` de `infra/docker/compose.yaml` hace un volcado al día, lo verifica y rota los
viejos, todo dentro de Docker.

## 1. Qué hace

- **Imagen**: `infra/docker/Dockerfile.respaldos` (misma imagen de PostgreSQL que `db`) con
  `infra/docker/respaldos/respaldos.sh`.
- **Cuándo**: uno al arrancar si no hay ninguno bueno; luego uno diario a las 08 UTC (constante
  `HORA`). Un fallo se reintenta cada 5 min.
- **Cómo**: `pg_dump --format=custom --compress=6` con la instantánea de una transacción
  `REPEATABLE READ`; en ella se cuentan las filas de cada tabla (`<volcado>.conteos`).
- **Verificación y rotación**: `pg_restore --list` (si falla, se descarta y se anota `ERROR`);
  7 diarios en `diarios/` y 4 semanales en `semanales/` (constantes `DIARIOS`, `SEMANALES`).
- **Registro y salud**: `/respaldos/registro.log`, `/respaldos/ultimo-ok`; el `HEALTHCHECK`
  (`respaldos salud`) marca `unhealthy` pasadas 26 h, y `scripts/vigilar.sh` también lo mira.
- **Dónde y credenciales**: volumen `<proyecto>_respaldos`, solo red `privada`, con el superusuario de
  `infra/docker/.env`. Sin variables propias.

## 2. Comandos

Con `C="-f infra/docker/compose.yaml"`:

```bash
docker compose $C exec respaldos respaldos listar                 # volcados + registro
docker compose $C exec respaldos respaldos ahora                  # uno ya (p. ej. antes de desplegar)
docker compose $C exec respaldos respaldos verificar /respaldos/diarios/<archivo>.dump
docker compose $C exec respaldos respaldos probar /respaldos/diarios/<archivo>.dump
docker compose $C exec respaldos respaldos salud
```

`probar` restaura el volcado en una base temporal, compara los conteos de todas las tablas con el
`.conteos` y la borra; sale con 1 si algo difiere y no toca la base en uso. Conviene hacerlo al mes.

## 3. Restaurar de verdad (desastre o error de datos)

Reemplaza los datos en uso: confirma antes con quien opere el sistema.

```bash
cd /ruta/al/despliegue
C="-f infra/docker/compose.yaml"
A=/respaldos/diarios/<archivo>.dump                       # elegir con `respaldos listar`
docker compose $C exec respaldos respaldos probar "$A"    # 0) probarlo primero
docker compose $C exec respaldos respaldos ahora          # 1) volcado del estado actual
env -i PATH="$PATH" HOME="$HOME" docker compose $C stop web media api   # 2) parar a quien escribe
# 3) base desde cero con el volcado (roles y contraseñas son del clúster: no cambian)
docker compose $C exec respaldos sh -c 'dropdb --force "$PGDATABASE" && createdb "$PGDATABASE" && pg_restore --exit-on-error --dbname="$PGDATABASE" '"$A"
env -i PATH="$PATH" HOME="$HOME" docker compose $C run --rm migrate     # 4) permisos y extensiones
env -i PATH="$PATH" HOME="$HOME" docker compose $C up -d
# 5) verificar: /api/health, iniciar sesión y `respaldos probar "$A"` otra vez
```

## 4. Sacar copias del servidor

Los volcados viven en el mismo servidor: protegen de errores de datos, no de perder el servidor. A mano
(llevan datos personales y secretos cifrados):
`docker compose $C exec -T respaldos cat /respaldos/diarios/<archivo>.dump > <destino seguro>/<archivo>.dump`.
La copia automática y cifrada fuera del servidor es [RESPALDO-EXTERNO.md](RESPALDO-EXTERNO.md).

## 5. Límites

- Con un solo servidor, perder el disco pierde la base y sus respaldos: lo cubre el respaldo externo.
- Usa el superusuario (lee todos los esquemas); mitigación: red interna y sin puertos.
- Los archivos subidos (volumen `storage`) no entran en el volcado: los copia `respaldo-externo`.
