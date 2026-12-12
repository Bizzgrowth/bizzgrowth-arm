import { createServer, type Server } from 'node:http'
import type { PgBoss } from 'pg-boss'
import type { DbHandle } from '../db/client'
import { type Heartbeat, startHeartbeat } from '../jobs/heartbeat'
import { MEDIA_QUEUE_NAMES } from '../jobs/media-access'
import type { Logger } from '../lib/logger'

/**
 * Salud REAL del servicio `media`. Antes `/health` solo probaba que el proceso respondía:
 * con la base caída o pg-boss detenido seguía en `healthy` sin procesar nada. Ahora un latido
 * comprueba cada `intervalMs`:
 *  - la base por el pool del procesamiento (`select 1` como app_media);
 *  - pg-boss por SU pool: las cuatro colas de multimedia existen y se pueden leer;
 *  - que los workers de pg-boss sigan registrados.
 * `GET /health` responde 200 si el último latido fue bien y es reciente, si no 503 (Docker marca
 * el contenedor `unhealthy` y `scripts/vigilar.sh` lo avisa). Un proceso colgado tampoco responde.
 */
export interface MediaHealthDeps {
  db: Pick<DbHandle, 'ping'>
  boss: Pick<PgBoss, 'getQueue' | 'getWipData'>
  logger: Logger
  intervalMs: number
}

export function startMediaHeartbeat(deps: MediaHealthDeps): Heartbeat {
  return startHeartbeat(
    async () => {
      await deps.db.ping()
      for (const name of MEDIA_QUEUE_NAMES) {
        if (!(await deps.boss.getQueue(name))) throw new Error(`cola ${name} inexistente`)
      }
      if (deps.boss.getWipData().length === 0) throw new Error('pg-boss sin workers activos')
    },
    {
      intervalMs: deps.intervalMs,
      timeoutMs: Math.min(10_000, deps.intervalMs),
      onFailure: (err) => deps.logger.error({ err }, 'salud: la base o la cola no responden'),
      onRecover: () => deps.logger.info('salud: la base y la cola responden de nuevo'),
    },
  )
}

export function serveHealth(
  heartbeat: Pick<Heartbeat, 'status' | 'lastOkAt'>,
  port: number,
): Server {
  const server = createServer((req, res) => {
    if (req.url !== '/health') {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'not_found', service: 'media' }))
      return
    }
    const healthy = heartbeat.status() === 'ok'
    const lastOk = heartbeat.lastOkAt()
    res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        status: healthy ? 'ok' : 'degraded',
        service: 'media',
        // Base + cola en un solo latido; cuándo fue el último bien (diagnóstico interno).
        checks: { heartbeat: healthy ? 'ok' : 'error' },
        lastOkAt: lastOk === null ? null : new Date(lastOk).toISOString(),
      }),
    )
  })
  server.listen(port, '0.0.0.0')
  return server
}
