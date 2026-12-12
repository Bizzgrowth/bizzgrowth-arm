import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/*
 * Campaña de pruebas del Empleado IA con IA REAL (fuera de la GATE: la config por defecto
 * solo incluye `*.test.ts`; estos archivos son `*.qa.ts`). Un solo trabajador; dentro del archivo
 * los escenarios corren de a `QA_CONCURRENCIA` a la vez (cada uno con su cliente o su persona).
 *
 *   cd apps/api && TEST_DATABASE_NAME=inmobiliaria_qa_test npm run qa:empleado
 *   QA_SOLO=A01,B03 …   solo esos escenarios          QA_REPETICIONES=1 …   críticos una sola vez
 *   QA_MODELO=gemini-3.5-flash …   otro modelo          QA_GRUPO=clientes|copiloto …   una parte
 *
 * Requiere la clave del proveedor en `apps/ai/.env` (ignorado por git) y PostgreSQL de desarrollo.
 * El global setup levanta el servicio de IA local (oculto, por PID propio) y lo detiene al final.
 * Resultados: `.cache/qa/-<fecha>.{json,md}` (ignorado por git; nunca se versionan).
 */
const contracts = fileURLToPath(new URL('../../packages/contracts/src/', import.meta.url))

export default defineConfig({
  resolve: {
    // Los contratos del PROPIO árbol (en un worktree el enlace de node_modules apunta al principal).
    alias: [
      { find: /^@inmobiliaria\/contracts$/, replacement: `${contracts}index.ts` },
      { find: /^@inmobiliaria\/contracts\/(.*)$/, replacement: `${contracts}$1.ts` },
    ],
  },
  test: {
    name: 'qa',
    environment: 'node',
    include: ['tests/qa/**/*.qa.ts'],
    globalSetup: ['tests/qa/support/global-setup.ts'],
    maxWorkers: 1,
    maxConcurrency: Number(process.env.QA_CONCURRENCIA ?? 4),
    testTimeout: 15 * 60_000,
    hookTimeout: 5 * 60_000,
    reporters: ['default'],
  },
})
