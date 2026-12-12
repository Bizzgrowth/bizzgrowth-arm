/*
 * Exporta el JSON Schema del bloque `assistant_config` (fuente de verdad: contracts,
 * `assistantRuntimeJsonSchema()`) al fixture versionado de la prueba de paridad del servicio de IA
 * (`apps/ai/tests/test_assistant_contract.py`).
 *
 * Regenerar tras cambiar `packages/contracts/src/assistant/**` (desde la raíz del repo):
 *   npx tsx apps/ai/scripts/exportar-esquema-asistente.ts
 * Opciones: `--check` no escribe y sale con 1 si el fixture quedó viejo; `--stdout` lo imprime.
 * Al escribir lo pasa por Biome (el fixture vive en `apps/**`, que revisa `biome check`); la
 * comparación de `--check` es por contenido JSON, no por formato.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assistantRuntimeJsonSchema } from '../../../packages/contracts/src/assistant/runtime'

const FIXTURE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../tests/support/assistant-runtime.schema.json',
)

const text = `${JSON.stringify(assistantRuntimeJsonSchema(), null, 2)}\n`
const args = new Set(process.argv.slice(2))

if (args.has('--stdout')) {
  process.stdout.write(text)
} else if (args.has('--check')) {
  const current = readFileSync(FIXTURE, 'utf8')
  if (JSON.stringify(JSON.parse(current)) !== JSON.stringify(JSON.parse(text))) {
    console.error(`Fixture desactualizado: ${FIXTURE}`)
    console.error('Regenerar con: npx tsx apps/ai/scripts/exportar-esquema-asistente.ts')
    process.exit(1)
  }
  console.log('Fixture al día.')
} else {
  writeFileSync(FIXTURE, text)
  // El lanzador de Biome con el mismo node (sin shell: la ruta puede tener espacios).
  const biome = createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome')
  const run = spawnSync(process.execPath, [biome, 'format', '--write', FIXTURE], {
    stdio: 'inherit',
  })
  if (run.status !== 0) process.exit(run.status ?? 1)
  console.log(`Escrito ${FIXTURE}`)
}
