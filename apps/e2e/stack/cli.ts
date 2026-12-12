import { stackDown, stackUp, WEB_URL } from './stack'

/*
 * Stack E2E a mano (para explorar o depurar):
 *   npm run e2e:stack:up     → deja base + API + web corriendo (127.0.0.1:18370-18372)
 *   npm run e2e:stack:down   → los baja (por PID) y borra el proyecto `inmo-e2e`
 * Con el stack arriba: `E2E_EXTERNAL_STACK=1 npm run e2e` (ni lo levanta ni lo baja).
 */
const cmd = process.argv[2]
if (cmd === 'up') {
  await stackUp()
  console.info(`[e2e] abierto en ${WEB_URL} (bajar con npm run e2e:stack:down)`)
} else if (cmd === 'down') {
  stackDown()
  console.info('[e2e] stack detenido (procesos terminados, contenedores parados)')
} else {
  console.error('uso: cli.ts up|down')
  process.exit(1)
}
