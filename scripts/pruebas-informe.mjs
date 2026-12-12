// Resume un informe JSON de vitest (`vitest run --reporter=json --outputFile=x.json`) para
// docs/proceso/PRUEBAS.md: totales y los N archivos más lentos.
//   node scripts/pruebas-informe.mjs x.json [N=20]
import { readFileSync } from 'node:fs'

const [ruta, n = '20'] = process.argv.slice(2)
if (!ruta) {
  console.error('Uso: node scripts/pruebas-informe.mjs informe.json [N]')
  process.exit(2)
}
const j = JSON.parse(readFileSync(ruta, 'utf8'))
const archivos = j.testResults
  .map((r) => ({
    f: r.name.replace(/^.*\/(apps|packages)\//, '$1/'),
    ms: Math.round(r.endTime - r.startTime),
    n: r.assertionResults.length,
    st: r.status,
  }))
  .sort((a, b) => b.ms - a.ms)
const suma = archivos.reduce((a, b) => a + b.ms, 0)
console.log(
  `archivos=${archivos.length} pruebas=${j.numTotalTests} ok=${j.numPassedTests} fallan=${j.numFailedTests} omitidas=${j.numPendingTests} suma_de_archivos=${(suma / 1000).toFixed(0)}s`,
)
const malos = archivos.filter((f) => f.st !== 'passed')
if (malos.length) console.log(`NO PASAN: ${malos.map((f) => f.f).join(', ')}`)
console.log('| s | pruebas | archivo |\n|--:|--:|---|')
for (const f of archivos.slice(0, Number(n))) {
  console.log(`| ${(f.ms / 1000).toFixed(1)} | ${f.n} | \`${f.f}\` |`)
}
