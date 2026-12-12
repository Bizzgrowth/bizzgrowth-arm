import pino from 'pino'
import { createRedis, type RedisHandle } from '../../src/lib/redis/client'

/*
 * Redis para las pruebas. Las que necesitan un Redis REAL solo corren con
 * `REDIS_TEST_URL` (un contenedor propio y temporal, nunca el del stack de desarrollo):
 *
 *   docker run -d --name inmo-redis-test-<tuyo> -p 127.0.0.1:6397:6379 redis:8.10.3-alpine3.23 \
 *     redis-server --save "" --appendonly no --user default on '>clave-de-prueba' '~*' '+@all' '-@dangerous'
 *   REDIS_TEST_URL=redis://:clave-de-prueba@127.0.0.1:6397/0 npx vitest run tests/<ruta>
 *   docker rm -f inmo-redis-test-<tuyo>
 *
 * `DOWN_REDIS_URL` apunta a un puerto sin nadie: simula Redis caído (la API debe degradar al
 * respaldo en PostgreSQL y seguir limitando). Esas pruebas corren siempre.
 */

export const REDIS_TEST_URL = process.env.REDIS_TEST_URL
export const DOWN_REDIS_URL = 'redis://:sin-redis@127.0.0.1:1/0'

/** Conexión de prueba ya lista (falla si el Redis de prueba no responde). */
export async function testRedis(url = REDIS_TEST_URL): Promise<RedisHandle> {
  if (!url) throw new Error('REDIS_TEST_URL no está definida')
  const handle = createRedis(url, pino({ level: 'silent' }))
  if (!(await handle.whenReady(5000))) throw new Error('el Redis de prueba no responde')
  return handle
}
