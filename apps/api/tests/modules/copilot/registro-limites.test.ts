import { describe, expect, it } from 'vitest'
import { COPILOT_ACTIONS, COPILOT_QUERIES } from '../../../src/modules/copilot/actions/registry'

/*
 * Las descripciones de la configuración pasaban de 600
 * caracteres y el servicio de IA respondía 422 a TODO turno de un administrador
 * (`CopilotCapabilityIn` tenía `description` y `params` ≤ 600; ahora ≤ 1 500, `name` ≤ 40; máx. 80 capacidades (47 hoy)). Las
 * pruebas de integración usan una IA falsa y no lo veían: este límite se comprueba aquí.
 */

/** Mismo tope que `apps/ai/app/copilot_schemas.py` (`CopilotCapabilityIn`). */
const LIMIT = 1500
const ALL = [...Object.values(COPILOT_ACTIONS), ...Object.values(COPILOT_QUERIES)]

describe('registro del copiloto: cabe en el contrato del servicio de IA', () => {
  it.each(ALL.map((d) => [d.kind, d] as const))(
    '%s: nombre ≤ 40, descripción y parámetros ≤ 1500',
    (_k, d) => {
      expect(d.kind.length).toBeLessThanOrEqual(40)
      expect(d.description.length).toBeLessThanOrEqual(LIMIT)
      expect(d.params.length).toBeLessThanOrEqual(LIMIT)
    },
  )

  it('a lo sumo 80 capacidades en total (límite del servicio de IA)', () => {
    expect(ALL.length).toBeLessThanOrEqual(80)
  })
})
