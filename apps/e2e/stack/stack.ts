import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * STACK AISLADO DE LAS PRUEBAS E2E (7.1). Nada se comparte con el stack de desarrollo:
 *   - PostgreSQL propio en Docker: proyecto `inmo-e2e`, 127.0.0.1:18370, datos en tmpfs;
 *   - migraciones + seed (2 inmobiliarias × 3 roles) con el código del repositorio;
 *   - API en el host (tsx src/index.ts) en 127.0.0.1:18371, con secretos aleatorios por corrida,
 *     sin integraciones externas (sin IA, sin geocodificación, sin correo, sin WhatsApp);
 *   - web COMPILADA (`vite build`) servida con `vite preview` en 127.0.0.1:18372 (mismo proxy
 *     /api y /media que Caddy).
 * Los procesos se guardan por PID en `<tmp>/inmo-e2e/state.json` y se matan SOLO por ese PID.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(here, '../../..')
const API_DIR = path.join(ROOT, 'apps/api')
const WEB_DIR = path.join(ROOT, 'apps/web')
const COMPOSE_FILE = path.join(ROOT, 'apps/e2e/compose.e2e.yaml')
/** Proyecto de Compose (y carpeta temporal): `E2E_PROJECT` para correr varios stacks a la vez. */
const PROJECT = process.env.E2E_PROJECT || 'inmo-e2e'

export const PORTS = {
  db: Number(process.env.E2E_DB_PORT ?? 18370),
  api: Number(process.env.E2E_API_PORT ?? 18371),
  web: Number(process.env.E2E_WEB_PORT ?? 18372),
}
export const WEB_URL = `http://127.0.0.1:${PORTS.web}`
export const API_URL = `http://127.0.0.1:${PORTS.api}`

const WORK_DIR = path.join(tmpdir(), PROJECT)
/** Secreto TOTP del superadministrador E2E (lo guarda la primera prueba que activa su 2FA). */
export const PLATFORM_TOTP_FILE = path.join(WORK_DIR, 'platform-totp.txt')
/** Pasos TOTP ya usados. */
export const PLATFORM_TOTP_STEPS_DIR = path.join(WORK_DIR, 'platform-totp-pasos')
const STATE_FILE = path.join(WORK_DIR, 'state.json')
export const LOG_DIR = path.join(WORK_DIR, 'logs')

interface StackState {
  pids: { name: string; pid: number }[]
  storage: string
}

const require = createRequire(import.meta.url)
const binOf = (pkg: string, rel: string, from: string) =>
  path.join(path.dirname(require.resolve(`${pkg}/package.json`, { paths: [from] })), rel)

/*
 * Contraseñas FIJAS de la base efímera (solo 127.0.0.1, datos en tmpfs): así la configuración de
 * los contenedores no cambia entre corridas y `up` solo los arranca (no los recrea).
 */
const pw = (name: string) => `e2e-local-${name}`

/** Entorno mínimo del sistema (sin heredar variables del usuario que apunten a su stack). */
function baseEnv(): Record<string, string> {
  const keep = [
    'PATH',
    'Path',
    'SystemRoot',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'ComSpec',
    'PATHEXT',
    'windir',
  ]
  const env: Record<string, string> = {}
  for (const k of keep) {
    const v = process.env[k]
    if (v) env[k] = v
  }
  return env
}

function compose(args: string[], env: Record<string, string> = {}) {
  execFileSync('docker', ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, ...args], {
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, ...env },
  })
}

function run(name: string, args: string[], cwd: string, env: Record<string, string>) {
  mkdirSync(LOG_DIR, { recursive: true })
  const log = openSync(path.join(LOG_DIR, `${name}.log`), 'w')
  try {
    execFileSync(process.execPath, args, {
      cwd,
      env,
      stdio: ['ignore', log, log],
      windowsHide: true,
    })
  } catch (err) {
    throw new Error(`${name} falló (ver ${path.join(LOG_DIR, `${name}.log`)}): ${String(err)}`)
  } finally {
    closeSync(log)
  }
}

function start(
  name: string,
  args: string[],
  cwd: string,
  env: Record<string, string>,
): ChildProcess {
  mkdirSync(LOG_DIR, { recursive: true })
  const log = openSync(path.join(LOG_DIR, `${name}.log`), 'w')
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', log, log],
    detached: true,
    windowsHide: true,
  })
  child.unref()
  closeSync(log)
  return child
}

async function waitFor(url: string, timeoutMs: number, name: string) {
  const deadline = Date.now() + timeoutMs
  let last = ''
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
      if (res.ok) return
      last = `HTTP ${res.status}`
    } catch (err) {
      last = String(err)
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`${name} no respondió en ${timeoutMs} ms (${url}): ${last} — logs en ${LOG_DIR}`)
}

function killPid(pid: number) {
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
    } else {
      process.kill(-pid, 'SIGTERM')
    }
  } catch {
    // ya terminó
  }
}

function readState(): StackState | null {
  if (!existsSync(STATE_FILE)) return null
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as StackState
  } catch {
    return null
  }
}

/**
 * Baja el stack SIN borrar nada: mata los procesos propios (por PID) y DETIENE el contenedor
 * (`docker compose stop`; los datos viven en tmpfs, así que el próximo `up` arranca con una base
 * vacía). Borrar el contenedor y las carpetas temporales es opcional: `E2E_PURGE=1`
 * (`docker compose down -v` + carpeta `<tmp>/inmo-e2e/storage`).
 */
export function stackDown() {
  const state = readState()
  for (const p of state?.pids ?? []) killPid(p.pid)
  const purge = process.env.E2E_PURGE === '1'
  try {
    compose(purge ? ['down', '-v', '--remove-orphans'] : ['stop'])
  } catch {
    // sin contenedores
  }
  if (purge && state?.storage) rmSync(state.storage, { recursive: true, force: true })
  mkdirSync(WORK_DIR, { recursive: true })
  writeFileSync(STATE_FILE, JSON.stringify({ pids: [], storage: '' }))
}

/** Levanta el stack completo (idempotente: si ya hay uno, lo baja primero). */
export async function stackUp() {
  stackDown()
  mkdirSync(WORK_DIR, { recursive: true })
  // Base nueva → el superadministrador vuelve a nacer sin 2FA (el secreto anterior no sirve).
  rmSync(PLATFORM_TOTP_FILE, { force: true })
  rmSync(PLATFORM_TOTP_STEPS_DIR, { recursive: true, force: true })
  // `stop` + `up`: el contenedor se reutiliza con tmpfs vacío (base nueva en cada corrida).
  const storage = path.join(WORK_DIR, 'storage')
  mkdirSync(storage, { recursive: true })
  const state: StackState = { pids: [], storage }
  const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
  save()

  const superPassword = pw('super')
  const db = (user: string, password: string) =>
    `postgres://${user}:${password}@127.0.0.1:${PORTS.db}/inmobiliaria_e2e`
  const roles = {
    app: db('app_user', pw('app')),
    admin: db('app_admin', pw('admin')),
    owner: db('inmo_owner', pw('owner')),
    superuser: db('e2e_super', superPassword),
  }

  console.info(`[e2e] PostgreSQL aislado (proyecto ${PROJECT}, puerto ${PORTS.db})`)
  compose(['up', '-d', '--wait', 'db'], {
    E2E_DB_PORT: String(PORTS.db),
    E2E_DB_SUPER_PASSWORD: superPassword,
  })

  const tsx = binOf('tsx', 'dist/cli.mjs', API_DIR)
  const common = { ...baseEnv(), NODE_ENV: 'development' }
  console.info('[e2e] migraciones + seed')
  run('migrate', [tsx, 'src/db/migrate.ts'], API_DIR, {
    ...common,
    DATABASE_URL: roles.app,
    DATABASE_ADMIN_URL: roles.admin,
    DATABASE_OWNER_URL: roles.owner,
    DATABASE_SUPERUSER_URL: roles.superuser,
  })
  run('seed', [tsx, 'src/db/seed/run.ts'], API_DIR, {
    ...common,
    DATABASE_ADMIN_URL: roles.admin,
    STORAGE_LOCAL_PATH: storage,
  })
  // Superadministrador de la consola + inmobiliaria nueva (publica al instante).
  run('platform-seed', [tsx, path.join(here, 'platform-seed.ts')], API_DIR, {
    ...common,
    DATABASE_ADMIN_URL: roles.admin,
    DATABASE_OWNER_URL: roles.owner,
  })

  // Servicio de multimedia (fotos de la prueba de propiedades): bundle del host + imagen media.
  console.info('[e2e] media: bundle + contenedor')
  const tsdown = binOf('tsdown', 'dist/run.mjs', API_DIR)
  run(
    'media-build',
    [tsdown, '-c', 'tsdown.media.config.ts', '--logLevel', 'warn'],
    API_DIR,
    common,
  )
  // El motor WebAssembly de onnxruntime-web (clasificador de moderación) va junto al bundle, como
  // en Dockerfile.media; sin él toda foto se publica sin análisis (con alerta para la plataforma).
  const ortDir = path.join(API_DIR, 'dist/media/ort')
  mkdirSync(ortDir, { recursive: true })
  for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
    copyFileSync(path.join(ROOT, 'node_modules/onnxruntime-web/dist', f), path.join(ortDir, f))
  }
  const inContainer = (url: string) => url.replace(`127.0.0.1:${PORTS.db}`, 'db:5432')

  console.info(`[e2e] API en ${API_URL}`)
  // `--import tsx` (sin el CLI de tsx): un solo proceso, que es el PID que se guarda y se mata.
  const api = start('api', ['--import', 'tsx', 'src/index.ts'], API_DIR, {
    ...common,
    PORT: String(PORTS.api),
    LOG_LEVEL: 'warn',
    DATABASE_URL: roles.app,
    DATABASE_ADMIN_URL: roles.admin,
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    APP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    PUBLIC_APP_URL: WEB_URL,
    API_PUBLIC_URL: `${WEB_URL}/api`,
    // Sin IA ni integraciones externas: puerto cerrado (falla al instante, sin DNS).
    AI_SERVICE_URL: 'http://127.0.0.1:9',
    AI_INTERNAL_TOKEN: randomBytes(16).toString('hex'),
    RATE_LIMIT_ENABLED: 'false',
    AUTH_REQUIRE_EMAIL_VERIFICATION: 'false',
    GEO_ENABLED: 'false',
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_PATH: storage,
    MEDIA_TMP_DIR: path.join(storage, '.tmp'),
  })
  if (api.pid) state.pids.push({ name: 'api', pid: api.pid })
  save()

  const vite = binOf('vite', 'bin/vite.js', WEB_DIR)
  const webEnv = {
    ...common,
    VITE_API_PROXY_TARGET: API_URL,
    VITE_TILES_PROXY_TARGET: 'http://127.0.0.1:9',
  }
  const dist = path.join(WEB_DIR, 'dist/index.html')
  if (process.env.E2E_SKIP_BUILD === '1' && existsSync(dist)) {
    console.info('[e2e] web: se reutiliza apps/web/dist (E2E_SKIP_BUILD=1)')
  } else {
    console.info('[e2e] web: vite build')
    run('web-build', [vite, 'build'], WEB_DIR, { ...webEnv, NODE_ENV: 'production' })
  }
  console.info(`[e2e] web en ${WEB_URL}`)
  const web = start(
    'web',
    [vite, 'preview', '--host', '127.0.0.1', '--port', String(PORTS.web), '--strictPort'],
    WEB_DIR,
    webEnv,
  )
  if (web.pid) state.pids.push({ name: 'web', pid: web.pid })
  save()

  await waitFor(`${API_URL}/health`, 90_000, 'API')
  // media arranca DESPUÉS de la API: pg-boss lo instala la API (media usa migrate: false).
  compose(['up', '-d', '--wait', 'media'], {
    E2E_DB_PORT: String(PORTS.db),
    E2E_DB_SUPER_PASSWORD: superPassword,
    E2E_MEDIA_DATABASE_ADMIN_URL: inContainer(roles.admin),
    E2E_STORAGE: storage,
    E2E_MEDIA_DIST: path.join(API_DIR, 'dist/media'),
  })
  await waitFor(`${WEB_URL}/`, 60_000, 'web')
  await waitFor(`${WEB_URL}/api/health`, 30_000, 'proxy /api')
  console.info('[e2e] stack listo')
}
