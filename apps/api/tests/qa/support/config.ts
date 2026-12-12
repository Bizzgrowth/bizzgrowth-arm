import path from 'node:path'

/*
 * Perillas de la campaña (variables de entorno, todas opcionales). Ningún secreto: la clave
 * del proveedor de IA la lee el servicio de IA de su propio `.env`; los tokens de aquí son los
 * ficticios de las pruebas (los mismos de `test-env.ts` / `buildTestApp`).
 */

if (!process.env.QA_RUN_ID) {
  process.env.QA_RUN_ID = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
}

const lista = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

export const QA = {
  runId: process.env.QA_RUN_ID,
  model: process.env.QA_MODELO ?? 'gemini-3.1-flash-lite',
  aiPort: Number(process.env.QA_PUERTO_IA ?? 4390),
  apiPort: Number(process.env.QA_PUERTO_API ?? 4391),
  /** Igual que `testEnv.AI_INTERNAL_TOKEN` (la API de prueba lo manda en X-Internal-Token). */
  aiToken: 'z'.repeat(20),
  /** Igual que `API_SERVICE_KEY` de `buildTestApp` (la IA lo manda a la pasarela). */
  serviceKey: 's'.repeat(40),
  /** Veces que corre un escenario crítico (variabilidad de la IA). */
  repeticiones: Number(process.env.QA_REPETICIONES ?? 3),
  solo: lista(process.env.QA_SOLO),
  grupo: process.env.QA_GRUPO ?? '',
  outDir: path.resolve(import.meta.dirname, '../../../../../.cache/qa'),
}
