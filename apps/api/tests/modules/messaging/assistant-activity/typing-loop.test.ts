import { describe, expect, it } from 'vitest'
import { startTypingLoop } from '../../../../src/modules/messaging/assistant-activity/typing-loop'

/*
 * «escribiendo…» del Empleado IA hacia el cliente: sale al empezar, se renueva (WhatsApp lo
 * apaga solo), vuelve entre una parte y otra, se detiene si una persona toma el chat y termina con
 * un único `paused`. Dos formas de proveedor: Evolution responde al terminar el `composing`; Meta
 * al instante.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function recorder(holdMs = 0) {
  const calls: { kind: 'composing' | 'paused'; ms?: number; at: number }[] = []
  const t0 = Date.now()
  return {
    calls,
    composing: async (ms: number) => {
      calls.push({ kind: 'composing', ms, at: Date.now() - t0 })
      if (holdMs) await sleep(Math.min(ms, holdMs))
    },
    paused: async () => {
      calls.push({ kind: 'paused', at: Date.now() - t0 })
    },
  }
}

describe('startTypingLoop', () => {
  it('composing al empezar, lo renueva y termina con UN paused', async () => {
    const r = recorder()
    const loop = startTypingLoop({ ...r, renewMs: 60 })
    await sleep(10)
    expect(r.calls.map((c) => c.kind)).toEqual(['composing'])
    await sleep(140)
    const renewals = r.calls.filter((c) => c.kind === 'composing').length
    expect(renewals).toBeGreaterThanOrEqual(2)
    await loop.stop()
    await loop.stop()
    await loop.done
    expect(r.calls.filter((c) => c.kind === 'paused')).toHaveLength(1)
    expect(r.calls.at(-1)?.kind).toBe('paused')
    const after = r.calls.length
    await sleep(120)
    expect(r.calls).toHaveLength(after)
  })

  it('Evolution (responde al terminar): renovación secuencial, sin solaparse', async () => {
    const r = recorder(50)
    const loop = startTypingLoop({ ...r, renewMs: 50 })
    await sleep(170)
    await loop.stop()
    await loop.done
    const comp = r.calls.filter((c) => c.kind === 'composing')
    expect(comp.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < comp.length; i++) {
      expect((comp[i]?.at ?? 0) - (comp[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(45)
    }
    expect(comp[0]?.ms).toBe(50)
  })

  it('kick: con el bucle dormido renueva ya (Meta); con un composing en curso lanza otro más corto (Evolution)', async () => {
    const meta = recorder()
    const a = startTypingLoop({ ...meta, renewMs: 10_000 })
    await sleep(10)
    a.kick()
    await sleep(10)
    expect(meta.calls.filter((c) => c.kind === 'composing')).toHaveLength(2)
    await a.stop()

    const evo = recorder(3_000)
    const b = startTypingLoop({ ...evo, renewMs: 3_000 })
    await sleep(10)
    b.kick()
    await sleep(10)
    const comp = evo.calls.filter((c) => c.kind === 'composing')
    expect(comp).toHaveLength(2)
    // El paralelo termina ANTES que el que está en curso (su `paused` no pisa al siguiente).
    expect(comp[1]?.ms).toBeLessThan(3_000 - 400)
    await b.stop()
  })

  it('heartbeat false (una persona tomó el chat): deja de renovar', async () => {
    const r = recorder()
    let alive = true
    const loop = startTypingLoop({ ...r, renewMs: 30, heartbeat: () => alive })
    await sleep(45)
    alive = false
    await sleep(80)
    await loop.done
    const n = r.calls.filter((c) => c.kind === 'composing').length
    await sleep(60)
    expect(r.calls.filter((c) => c.kind === 'composing')).toHaveLength(n)
  })

  it('tope de duración y errores del proveedor ignorados', async () => {
    let n = 0
    const loop = startTypingLoop({
      renewMs: 10,
      maxMs: 50,
      composing: async () => {
        n++
        throw new Error('caído')
      },
      paused: async () => {
        throw new Error('caído')
      },
    })
    await loop.done
    expect(n).toBeGreaterThanOrEqual(2)
    await expect(loop.stop()).resolves.toBeUndefined()
  })

  it('sin proveedor (solo latido interno): no envía nada al cliente', async () => {
    let beats = 0
    const loop = startTypingLoop({
      renewMs: 20,
      heartbeat: () => {
        beats++
        return true
      },
    })
    await sleep(70)
    await loop.stop()
    expect(beats).toBeGreaterThanOrEqual(2)
  })
})
