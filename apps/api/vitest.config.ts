import { defineConfig } from 'vitest/config'

// Dos proyectos:
//  - unit: pruebas sin base de datos.
//  - db:   pruebas contra PostgreSQL real (las de `tests/db/**` y las de integración de la API
//          `*.int.test.ts`). globalSetup prepara un molde migrado y sembrado (una sola vez) y una copia por
//          trabajador (CREATE DATABASE … TEMPLATE …); las copias se eliminan al terminar. Requiere DATABASE_SUPERUSER_URL
//          y las URLs de roles (apps/api/.env o variables de entorno; ver .env.example).
export default defineConfig({
  test: {
    // Tope por defecto (regla del proyecto: nunca más de 2 trabajadores en la máquina del usuario).
    maxWorkers: 2,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/db/**/*.test.ts', 'tests/**/*.int.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'db',
          environment: 'node',
          include: ['tests/db/**/*.test.ts', 'tests/**/*.int.test.ts'],
          globalSetup: ['tests/support/db/global-setup.ts'],
          // cada trabajador tiene su PROPIA copia de la base (clonada del molde, ver
          // tests/support/db/molde.ts): los archivos de BD corren en paralelo entre trabajadores y
          // en serie dentro de cada uno (la copia se comparte entre los archivos de ese trabajador).
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
})
