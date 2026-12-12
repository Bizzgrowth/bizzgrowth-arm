# Política de seguridad

## Reportar una vulnerabilidad

No abras un issue público. Usa los **avisos de seguridad privados de GitHub** del repositorio
(pestaña *Security* → *Report a vulnerability*). Incluye:

- qué ocurre y qué impacto tiene;
- pasos para reproducirlo (versión o commit, configuración);
- si es posible, una propuesta de corrección.

Responderemos lo antes posible, coordinaremos la corrección contigo y, si quieres, te
reconoceremos en la nota de la corrección.

## Alcance

Cualquier parte de este repositorio: API, panel, portal público, servicio de IA, imágenes de Docker
y scripts. Las instalaciones de terceros (servidores, claves, datos) son responsabilidad de quien las
opera: guía de endurecimiento y operación en `docs/seguridad/`.

## Buenas prácticas para quien despliega

- Genera los secretos con `npm run setup:env` y pásalos a archivos de Docker con
  `scripts/secretos-a-docker.sh` (ver `docs/seguridad/SECRETOS.md`).
- No publiques los `.env` ni la carpeta `secrets/`; están en `.gitignore`.
- Rota los secretos periódicamente (`scripts/rotar-secretos.sh`, `docs/seguridad/ROTACION.md`).
- Activa la verificación en dos pasos de los administradores y el reto anti-bots en producción.
