// Guarda de estructura del proyecto (corre en `npm run gate:static`). Falla si:
//  1. Hay una prueba o un ayudante de prueba dentro del código (`src/`, `build-plugins/`, código
//     Python fuera de `apps/ai/tests/` o `apps/stt/tests/`): las pruebas van en `apps/<app>/tests/` y
//     `packages/contracts/tests/`, con la misma estructura de carpetas que el código.
//  2. Un archivo de código pasa de MAX líneas. Los que ya pasaban están en
//     EXCEPCIONES con su tamaño de entonces como tope: no pueden crecer, y al dividirlos se quitan
//     de la lista (la lista solo puede encogerse).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const MAX = 500
const EXCEPCIONES = {}

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)
const errores = []

const CODIGO = /^(apps\/(api|web)\/src|apps\/web\/build-plugins|packages\/contracts\/src)\//
const PRUEBA = /(\.test\.tsx?|\.test-helpers?\.tsx?|\/test-helpers?\.tsx?)$|\/(test|tests|__tests__)\//
for (const f of files) {
  if (CODIGO.test(f) && PRUEBA.test(f)) errores.push(`prueba dentro del código (muévela a tests/): ${f}`)
  const py = /^apps\/(ai|stt)\//.exec(f)
  if (py && !f.startsWith(`apps/${py[1]}/tests/`) && /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(f))
    errores.push(`prueba de Python fuera de apps/${py[1]}/tests/: ${f}`)
}

const MEDIBLE = /^(apps\/(api|web)\/src|apps\/web\/build-plugins|packages\/contracts\/src|apps\/ai|apps\/stt)\/.*\.(ts|tsx|py)$/
const GENERADO = /routeTree\.gen\.ts$|\/migrations\/|^apps\/(ai|stt)\/tests\//
for (const f of files) {
  if (!MEDIBLE.test(f) || GENERADO.test(f)) continue
  let n
  try {
    n = readFileSync(f, 'utf8').split('\n').length - 1
  } catch {
    continue
  }
  const tope = EXCEPCIONES[f] ?? MAX
  if (n > tope)
    errores.push(
      EXCEPCIONES[f]
        ? `${f}: ${n} líneas (tope ${tope} mientras se divide; no puede crecer)`
        : `${f}: ${n} líneas (máximo ${MAX}: divídelo en módulos)`,
    )
}
for (const f of Object.keys(EXCEPCIONES)) {
  if (!files.includes(f)) errores.push(`EXCEPCIONES lista un archivo que ya no existe: ${f} (quítalo)`)
}

if (errores.length) {
  console.error(`Estructura: ${errores.length} problema(s)\n - ${errores.join('\n - ')}`)
  process.exit(1)
}
console.log(`Estructura OK (${Object.keys(EXCEPCIONES).length} archivos grandes pendientes de dividir)`)
