import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { clientesAgenda } from './escenarios/clientes-agenda'
import { clientesAvanzado } from './escenarios/clientes-avanzado'
import { clientesBasico } from './escenarios/clientes-basico'
import { clientesVentas } from './escenarios/clientes-ventas'
import { copilotoCambios } from './escenarios/copiloto-cambios'
import { copilotoConfig } from './escenarios/copiloto-config'
import { copilotoConsultas } from './escenarios/copiloto-consultas'
import { copilotoImagenes } from './escenarios/copiloto-imagenes'
import { copilotoParidad } from './escenarios/copiloto-paridad'
import { copilotoPeriodos } from './escenarios/copiloto-periodos'
import { spamEscenarios } from './escenarios/spam'
import { buildQaApp, type QaApp } from './support/app'
import { QA } from './support/config'
import { installMedia } from './support/drivers'
import { correr, type Escenario, escribirResumen, resultados } from './support/escenario'
import { type Horizonte, seedHorizonte } from './support/seed-horizonte'

/*
 * Campaña de pruebas del Empleado IA con IA REAL (docs/proceso/QA-EMPLEADO-IA.md).
 * Primero los clientes (parte A), después el copiloto del equipo (parte B); dentro de cada parte
 * los escenarios corren de a QA_CONCURRENCIA a la vez y los críticos QA_REPETICIONES veces.
 * Un escenario que no cumple su criterio falla aquí y queda con su conversación en el resumen.
 */

let app: QaApp
let g: Horizonte

beforeAll(async () => {
  app = await buildQaApp()
  installMedia(app)
  g = await seedHorizonte(app)
})

afterAll(async () => {
  if (!app) return
  const file = escribirResumen(app)
  const ok = resultados.filter((r) => r.cumple === true).length
  const no = resultados.filter((r) => r.cumple === false).length
  console.log(`\nQA: ${ok} cumplen, ${no} no cumplen · resumen en ${file}\n`)
  await app.close()
})

const elegidos = (lista: Escenario[]) =>
  lista.filter((e) => (QA.solo.length ? QA.solo.includes(e.id) : true))

/** Las repeticiones de un mismo escenario van una tras otra (tocan los mismos datos). */
const enFila = new Map<string, Promise<unknown>>()

function parte(nombre: string, lista: Escenario[]) {
  if ((QA.grupo && QA.grupo !== nombre) || elegidos(lista).length === 0) return
  describe(nombre, () => {
    for (const e of elegidos(lista)) {
      const reps = e.critico ? QA.repeticiones : 1
      for (let rep = 1; rep <= reps; rep++) {
        it.concurrent(`${e.id}.${rep} ${e.titulo}`, async () => {
          const turno = (enFila.get(e.id) ?? Promise.resolve()).then(() => correr(app, g, e, rep))
          enFila.set(
            e.id,
            turno.catch(() => null),
          )
          const r = await turno
          expect(r.checks.filter((c) => !c.ok).map((c) => c.desc)).toEqual([])
        })
      }
    }
  })
}

// venta y agenda más exigentes (A44–A52).
parte('clientes', [...clientesBasico, ...clientesAvanzado, ...clientesVentas, ...clientesAgenda])
// spam de contenido (12 que no son clientes) y 6 clientes que se le parecen.
parte('spam', spamEscenarios)
parte('copiloto', [
  ...copilotoConsultas,
  ...copilotoCambios,
  ...copilotoParidad,
  ...copilotoPeriodos,
  ...copilotoConfig,
  // imágenes con IA (las que generan, solo con QA_IMAGES=1).
  ...copilotoImagenes,
])
