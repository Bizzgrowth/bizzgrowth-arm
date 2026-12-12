// Dependencias de ejecución de la imagen `api` (lo usa infra/docker/Dockerfile.api).
//
// La API se empaqueta AUTOCONTENIDA (apps/api/tsdown.config.ts): solo los paquetes nativos de
// `API_EXTERNALS` quedan fuera del bundle. Este script instala EXACTAMENTE esos paquetes, con la
// versión y la integridad del package-lock.json del monorepo (sin arrastrar el resto del árbol).
//
//   node prod-deps.mjs prepare <package-lock.json> <tsdown.config.ts> <dir>  → <dir>/package.json
//   node prod-deps.mjs verify  <package-lock.json> <dir>                      → falla si difiere
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [mode, lockPath, ...rest] = process.argv.slice(2)
const lock = JSON.parse(readFileSync(lockPath, 'utf8')).packages

function fail(message) {
  console.error(`prod-deps: ${message}`)
  process.exit(1)
}

if (mode === 'prepare') {
  const [configPath, dir] = rest
  const match = readFileSync(configPath, 'utf8').match(/API_EXTERNALS\s*=\s*\[([^\]]*)\]/)
  if (!match) fail(`no se encontró API_EXTERNALS en ${configPath}`)
  const names = [...match[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2])
  const dependencies = {}
  for (const name of names) {
    const entry = lock[`node_modules/${name}`]
    if (!entry?.version) fail(`${name} no está en package-lock.json`)
    dependencies[name] = entry.version
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'api-runtime', private: true, dependencies }, null, 2),
  )
  console.log(`prod-deps: ${JSON.stringify(dependencies)}`)
} else if (mode === 'verify') {
  const [dir] = rest
  const installed = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).packages
  let checked = 0
  for (const [path, entry] of Object.entries(installed)) {
    if (!path) continue
    const expected = lock[path]
    if (!expected) fail(`${path} no está en el package-lock.json del monorepo`)
    if (expected.version !== entry.version || expected.integrity !== entry.integrity) {
      fail(`${path}: ${entry.version} no coincide con el lockfile (${expected.version})`)
    }
    checked++
  }
  console.log(`prod-deps: ${checked} paquetes verificados contra package-lock.json`)
} else {
  fail('uso: prepare|verify')
}
