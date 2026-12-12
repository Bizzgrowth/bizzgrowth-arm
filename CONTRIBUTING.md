# Cómo contribuir

¡Gracias por querer mejorar Bizzgrowth ARM! Las contribuciones se hacen con *pull requests* en
GitHub.

## Proponer un cambio

1. Abre un issue si el cambio es grande (nueva función, cambio de comportamiento) para acordar el
   enfoque antes de escribir código.
2. Haz un fork y crea una rama (`feat/...`, `fix/...`, `docs/...`).
3. Levanta el entorno de desarrollo (README, «Instalación rápida»).
4. Escribe el cambio con sus pruebas y verifica (abajo).
5. Abre el pull request explicando qué cambia y por qué. Mantén los cambios pequeños y enfocados.

## Convenciones del código

- Todo el producto está en **español** (interfaz, mensajes, documentación y commits).
- TypeScript estricto: sin `any` ni `@ts-ignore`. Biome (comillas simples, sin punto y coma) y, en
  Python, ruff.
- Archivos `kebab-case`; componentes `PascalCase`; hooks `useX`. Alias `@/` → `apps/web/src`.
- Archivos de código de 500 líneas como máximo; cada cosa en su módulo.
- Las pruebas viven en `tests/` de cada app o paquete, con la misma estructura que `src/`.
- Los contratos Zod de `packages/contracts` son la fuente única de tipos entre web y API. Respuestas
  `{ success: true, data }` / `{ success: false, error: { code, message } }`.
- Toda ruta de la API declara su permiso en `packages/contracts/src/route-policies.ts`; lo que un
  rol no puede ver no se muestra ni se devuelve (`docs/seguridad/PERMISOS.md`).
- Base de datos: RLS en toda tabla de negocio, migraciones con `npm run db:generate`.
- Secretos solo en `.env` (ignorados por git); nunca en el código ni en commits.

## Verificar antes de enviar

```bash
npm run test:afectado        # solo las pruebas que dependen de lo que cambiaste
npm run gate:static          # estructura, Biome, tipos y ruff
```

La integración continua de GitHub corre lint, tipos, pruebas y auditoría de dependencias sin secretos.
Más detalle en `docs/proceso/PRUEBAS.md`.

## Licencia

Al contribuir aceptas que tu aporte se publique bajo la licencia Apache 2.0 del proyecto.
