import type { Tx } from '../../../db/client'
import type { TxOptions } from '../../../db/tenant'
import type { Scope } from '../../../lib/scope'

/*
 * PRUEBA EN SECO. Corre el MISMO servicio del panel (agendar, mover una cita…) dentro de una
 * transacción que SIEMPRE se deshace: así la propuesta valida exactamente lo que validará el SÍ
 * (horarios, choques, aprobación del propietario, asesor libre) y muestra el resultado real (estado
 * con que queda, asesor elegido) sin guardar nada. Auditoría, outbox y NOTIFY viven en la misma
 * transacción: también se deshacen.
 */

class Rollback extends Error {
  constructor(readonly value: unknown) {
    super('copiloto: prueba en seco')
  }
}

export async function dryRun<T>(scope: Scope, fn: (s: Scope) => Promise<T>): Promise<T> {
  const db: Scope['db'] = {
    read: (f) => scope.db.read(f),
    run: async <R>(f: (tx: Tx) => Promise<R>, options?: TxOptions): Promise<R> => {
      try {
        await scope.db.run(async (tx) => {
          throw new Rollback(await f(tx))
        }, options)
      } catch (err) {
        if (err instanceof Rollback) return err.value as R
        throw err
      }
      throw new Error('copiloto: la prueba en seco no se deshizo')
    },
  }
  return fn({ ...scope, db })
}
