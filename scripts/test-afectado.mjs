// `npm run test:afectado`: corre SOLO las pruebas que dependen de lo que cambiaste.
//
// Archivos cambiados = diferencia contra `origin/main` (merge-base) + cambios sin confirmar +
// archivos nuevos sin seguir. Por cada espacio de trabajo de Node (apps/api, apps/web,
// packages/contracts) usa `vitest related`, que sigue el grafo de imports (también a través de
// los paquetes del monorepo: un cambio en contracts dispara las pruebas de api y web que lo
// importan). Para Python (apps/ai, apps/stt) corre las pruebas modificadas y las que mencionan
// el módulo cambiado; si no encuentra ninguna, corre la carpeta `tests/` de esa app.
//
// Reglas del proyecto: siempre `--maxWorkers=2`; las pruebas de BD usan tu propia base
// (`TEST_DATABASE_NAME`, por omisión `inmobiliaria_<rama>_test`). Nunca corras esto en paralelo
// con otra suite. Opciones: `--dry` (solo muestra qué correría), `--base=<ref>` (por omisión
// `origin/main`), `--` y lo que siga se pasa a vitest/pytest.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const raiz = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const corte = args.indexOf('--')
const extra = corte >= 0 ? args.slice(corte + 1) : []
const opciones = corte >= 0 ? args.slice(0, corte) : args
const dry = opciones.includes('--dry')
const base = opciones.find((a) => a.startsWith('--base='))?.slice(7) ?? 'origin/main'
/** `--solo=apps/api,apps/web`: solo esas suites (p. ej. para no repetir las que ya pasaron). */
const solo = (opciones.find((a) => a.startsWith('--solo='))?.slice(7) ?? '')
  .split(',')
  .filter(Boolean)

const git = (...a) => execFileSync('git', a, { cwd: raiz, encoding: 'utf8' }).split('\n').filter(Boolean)

let referencia = base
try {
  referencia = git('merge-base', 'HEAD', base)[0]
} catch {
  console.error(`No se pudo calcular el merge-base con ${base}; se usa ${base} tal cual.`)
}
const cambiados = [
  ...new Set([
    ...git('diff', '--name-only', '--diff-filter=d', referencia),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]),
].filter((f) => existsSync(join(raiz, f)))

if (cambiados.length === 0) {
  console.log('Sin cambios respecto a', base, '- nada que correr.')
  process.exit(0)
}

const rama = git('rev-parse', '--abbrev-ref', 'HEAD')[0] ?? 'local'
const baseDatos =
  process.env.TEST_DATABASE_NAME ??
  `inmobiliaria_${rama.replace(/[^a-z0-9]+/gi, '_').toLowerCase().slice(0, 30)}_test`

const JS = /\.(ts|tsx|json|css)$/
const nodeWs = ['apps/api', 'apps/web', 'packages/contracts']
const jsCambiados = cambiados.filter((f) => JS.test(f) && !f.endsWith('.d.ts'))
const trabajos = []

for (const ws of nodeWs) {
  // api y web reciben sus propios archivos y los de contracts (que ambas importan); contracts solo
  // los suyos. Las pruebas tocadas se corren siempre; el resto entra por el grafo de imports.
  const tocados = jsCambiados.filter(
    (f) => f.startsWith(`${ws}/`) || (ws !== 'packages/contracts' && f.startsWith('packages/contracts/')),
  )
  if (tocados.length === 0) continue
  trabajos.push({
    nombre: ws,
    cwd: join(raiz, ws),
    // vitest se lanza con el MISMO node y su archivo de entrada: sin `npx` ni shell (en Windows
    // `npx` sin shell fallaba en silencio y con cmd la lista de archivos excede su límite).
    cmd: process.execPath,
    args: [
      join(raiz, 'node_modules/vitest/vitest.mjs'),
      'related',
      '--run',
      '--passWithNoTests',
      '--maxWorkers=2',
      ...extra,
      ...tocados.map((f) => join(raiz, f)),
    ],
    env: ws === 'apps/api' ? { TEST_DATABASE_NAME: baseDatos } : {},
  })
}

function archivos(dir) {
  const salida = []
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (e === '__pycache__' || e === '.venv') continue
    if (statSync(p).isDirectory()) salida.push(...archivos(p))
    else if (e.endsWith('.py')) salida.push(p)
  }
  return salida
}

for (const app of ['ai', 'stt']) {
  const dir = `apps/${app}`
  const py = cambiados.filter((f) => f.startsWith(`${dir}/`) && f.endsWith('.py'))
  if (py.length === 0) continue
  const pruebas = new Set(py.filter((f) => f.startsWith(`${dir}/tests/`) && /test_[^/]*\.py$/.test(f)))
  const todas = archivos(join(raiz, dir, 'tests')).filter((f) => /test_[^/]*\.py$/.test(f))
  for (const f of py.filter((x) => !x.startsWith(`${dir}/tests/`))) {
    // `app/tools/x.py` -> menciona `tools.x` / `tools/x` / `from app.tools import x`.
    const modulo = f.slice(dir.length + 1).replace(/\.py$/, '').replace(/\/__init__$/, '')
    const punto = modulo.replaceAll('/', '.')
    const hoja = modulo.split('/').pop()
    for (const t of todas) {
      const texto = readFileSync(t, 'utf8')
      if (texto.includes(punto) || new RegExp(`from\\s+${modulo.split('/').slice(0, -1).join('\\.')}\\s+import[^\\n]*\\b${hoja}\\b`).test(texto)) {
        pruebas.add(relative(raiz, t))
      }
    }
  }
  const lista = [...pruebas].map((f) => relative(join(raiz, dir), join(raiz, f)))
  trabajos.push({
    nombre: dir,
    cwd: join(raiz, dir),
    cmd: 'uv',
    args: ['run', 'pytest', ...(lista.length > 0 ? lista : ['tests']), ...extra],
    env: {},
  })
}

if (trabajos.length === 0) {
  console.log('Los archivos cambiados no tocan código con pruebas (solo documentación/configuración).')
  process.exit(0)
}

let fallo = false
for (const t of trabajos) {
  if (solo.length && !solo.includes(t.nombre)) continue
  console.log(`\n== ${t.nombre}: ${t.cmd} ${t.args.map((a) => a.replace(`${raiz}/`, '')).join(' ')}`)
  if (dry) continue
  const r = spawnSync(t.cmd, t.args, {
    cwd: t.cwd,
    stdio: 'inherit',
    env: { ...process.env, ...t.env },
  })
  if (r.error) console.error(`No se pudo lanzar ${t.cmd}: ${r.error.message}`)
  if (r.status !== 0) fallo = true
}
process.exit(fallo ? 1 : 0)
