import { defineConfig } from 'tsdown'

// Paquetes que NO se pueden incrustar (binarios nativos `.node`): quedan externos y son lo único
// que la imagen instala en node_modules (infra/docker/Dockerfile.api los lee de esta lista).
export const API_EXTERNALS = ['@node-rs/argon2']

// Bundles de producción: la API (`dist/index.mjs`), el migrador (`dist/migrate.mjs`, servicio
// one-shot `migrate`) y la CLI de plataforma (`dist/platform-admin.mjs`). AUTOCONTENIDOS: todas las dependencias npm (y el paquete de contratos del
// monorepo) se incrustan salvo los nativos de `API_EXTERNALS`; `onlyImport` hace fallar el build
// si el bundle intentara importar cualquier otro paquete en tiempo de ejecución.
// El servicio de multimedia tiene su propio bundle autocontenido: `tsdown.media.config.ts`.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    migrate: 'src/db/migrate.ts',
    // CLI de superadministradores de la plataforma: `node dist/platform-admin.mjs`.
    'platform-admin': 'src/modules/platform/cli.ts',
    // Re-cifrado al rotar claves (SEC-16): `node dist/rotar-secretos.mjs`, ver docs/seguridad/ROTACION.md.
    'rotar-secretos': 'src/cli/rotar-secretos.ts',
    // Comprobación de contrato con datos reales tras cada despliegue: `node dist/contratos.mjs`.
    contratos: 'src/cli/contratos.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  deps: {
    alwaysBundle: (id) => !API_EXTERNALS.some((name) => id === name || id.startsWith(`${name}/`)),
    onlyImport: API_EXTERNALS,
  },
})
