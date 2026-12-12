#!/usr/bin/env node
// Auditoría de dependencias npm de la GATE (`npm run gate:audit`).
// Falla ante cualquier vulnerabilidad SALVO las aceptadas abajo, que deben cumplir TODO:
//  - sin versión corregida publicada (si aparece una, la excepción deja de valer y la GATE falla),
//  - solo en herramientas de compilación/pruebas (nunca en lo que corre en producción),
//  - justificación y fecha de caducidad (pasada la fecha, la GATE falla y hay que revisarla).
// Cada excepción lleva su advisory y una fecha de caducidad.
import { execFileSync } from 'node:child_process'

const ACEPTADAS = {
  // ReDoS con extglobs repetidos (GHSA-fc5q-39xc-vjpf). Afecta a picomatch <= 4.0.7
  // (la última) y no hay parche. Solo lo usan Vite, Vitest, tsdown y el plugin del router al
  // compilar/probar, con patrones escritos por nosotros: nada de lo que corre en producción
  // (la API es un bundle de tsdown; la web, archivos estáticos). Tarea 7.8.
  picomatch: { advisory: 'GHSA-fc5q-39xc-vjpf', caduca: '2026-12-31' },
}

let raw
try {
  // En Windows `npm` es `npm.cmd` y solo se resuelve con shell.
  raw = execFileSync('npm', ['audit', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  })
} catch (e) {
  // npm audit sale con código ≠ 0 cuando encuentra algo: el JSON viene igual en stdout.
  raw = e.stdout
}
const report = JSON.parse(raw)
const vulns = report.vulnerabilities ?? {}
const hoy = new Date().toISOString().slice(0, 10)
const problemas = []
const aceptadas = new Set()

// Las vulnerabilidades "vía" otra (fdir, vite…) se resuelven siguiendo su cadena hasta la raíz.
function raices(nombre, visto = new Set()) {
  if (visto.has(nombre)) return []
  visto.add(nombre)
  const v = vulns[nombre]
  if (!v) return []
  return v.via.flatMap((via) => (typeof via === 'string' ? raices(via, visto) : [{ paquete: nombre, via }]))
}

for (const nombre of Object.keys(vulns)) {
  for (const { paquete, via } of raices(nombre)) {
    const regla = ACEPTADAS[paquete]
    const id = String(via.url ?? '').split('/').pop()
    if (!regla || regla.advisory !== id) {
      problemas.push(`${paquete}: ${via.title} (${via.url})`)
    } else if (hoy > regla.caduca) {
      problemas.push(`${paquete}: la excepción ${id} caducó el ${regla.caduca}; revisarla`)
    } else if (vulns[paquete]?.fixAvailable && vulns[paquete].fixAvailable.name === paquete) {
      problemas.push(`${paquete}: ya hay versión corregida; actualizar y quitar la excepción ${id}`)
    } else {
      aceptadas.add(`${paquete} ${id} (hasta ${regla.caduca})`)
    }
  }
}

for (const a of aceptadas) console.log(`aceptada: ${a}`)
if (problemas.length) {
  console.error([...new Set(problemas)].map((p) => `VULNERABLE: ${p}`).join('\n'))
  process.exit(1)
}
console.log('npm audit: sin vulnerabilidades fuera de las excepciones documentadas')
