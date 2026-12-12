/*
 * Proceso hijo del PRE-RENDER: `node prerender-runner.ts <bundle.mjs> <salida.json> <ruta>…`
 * (Node ejecuta TypeScript sin compilar: solo sintaxis borrable, sin imports relativos).
 *
 * Instala un DOM de happy-dom como entorno global (como un navegador), importa el bundle de
 * `src/prerender.tsx`, renderiza cada ruta y escribe `{ [ruta]: PrerenderResult }`. Va en un
 * proceso aparte porque el entorno global queda modificado y React/happy-dom dejan recursos
 * abiertos (MessagePort, temporizadores) que impedían terminar el build: aquí se sale con
 * `process.exit` al acabar.
 */
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { Window } from 'happy-dom'

interface PrerenderModule {
  render(url: string): Promise<{ html: string; title?: string; description?: string }>
}

/** Se reemplazan aunque Node ya tenga los suyos (deben ser los del DOM simulado). */
const FORCED_GLOBALS = new Set(['window', 'self', 'document', 'navigator', 'location'])

/** Todas las claves de la ventana (propias y de su cadena de prototipos). */
function windowKeys(win: object): Set<string> {
  const keys = new Set<string>()
  for (let o: object | null = win; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) if (k !== 'constructor') keys.add(k)
  }
  return keys
}

function installDom(url: string) {
  const win = new Window({ url, width: 1280, height: 800 })
  const source = win as unknown as Record<string, unknown>
  for (const key of windowKeys(win)) {
    if (key in globalThis && !FORCED_GLOBALS.has(key)) continue
    const value = key === 'window' || key === 'self' ? win : source[key]
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      // Métodos de la ventana (addEventListener, matchMedia…) ligados a ella; clases tal cual.
      value: typeof value === 'function' && /^[a-z]/.test(key) ? value.bind(win) : value,
    })
  }
  return win
}

async function main() {
  const [bundle, out, ...routes] = process.argv.slice(2)
  if (!bundle || !out || routes.length === 0) {
    throw new Error('uso: prerender-runner.ts <bundle.mjs> <salida.json> <ruta>…')
  }
  const results: Record<string, unknown> = {}
  let mod: PrerenderModule | undefined
  for (const route of routes) {
    const win = installDom(`http://localhost${route}`)
    mod ??= (await import(pathToFileURL(bundle).href)) as PrerenderModule
    results[route] = await mod.render(route)
    await win.happyDOM.abort()
  }
  await writeFile(out, JSON.stringify(results))
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  },
)
