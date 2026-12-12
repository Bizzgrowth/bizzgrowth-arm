import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { TestProject } from 'vitest/node'
import dbSetup from '../../support/db/global-setup'
import { QA } from './config'

/*
 * Prepara la campaña: la base de prueba (mismo molde y copia que las pruebas de BD) y el
 * servicio de IA REAL en local (Python de `apps/ai/.venv`, oculto, sin ventanas), con la pasarela
 * del asistente apuntando al servidor HTTP que abre la batería (`QA.apiPort`). La clave del
 * proveedor la lee el propio servicio de `apps/ai/.env` (ignorado por git): nunca pasa por aquí.
 * Al terminar se detiene SOLO el proceso que se lanzó (por su PID).
 */

const AI_DIR = path.resolve(import.meta.dirname, '../../../../ai')

function pythonDelServicio(): string {
  const win = path.join(AI_DIR, '.venv', 'Scripts', 'python.exe')
  const nix = path.join(AI_DIR, '.venv', 'bin', 'python')
  if (existsSync(win)) return win
  if (existsSync(nix)) return nix
  throw new Error('QA: falta apps/ai/.venv (correr `cd apps/ai && uv sync`)')
}

async function esperarSalud(url: string, ms = 60_000) {
  const hasta = Date.now() + ms
  while (Date.now() < hasta) {
    try {
      const r = await fetch(url)
      if (r.ok) {
        const body = (await r.json()) as { data?: { ai_configured?: boolean } }
        if (!body.data?.ai_configured)
          throw new Error('QA: el servicio de IA no tiene clave (apps/ai/.env)')
        return
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('QA:')) throw e
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`QA: el servicio de IA no respondió en ${url}`)
}

function detener(proc: ChildProcess) {
  if (!proc.pid || proc.exitCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true })
  } else {
    proc.kill('SIGTERM')
  }
}

export default async function setup(project: TestProject) {
  if (!process.env.TEST_DATABASE_NAME) process.env.TEST_DATABASE_NAME = 'inmobiliaria_qa_test'
  const teardownDb = await dbSetup(project)
  mkdirSync(QA.outDir, { recursive: true })
  const log = createWriteStream(path.join(QA.outDir, `servicio-ia-${QA.runId}.log`))
  const proc = spawn(
    pythonDelServicio(),
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(QA.aiPort)],
    {
      cwd: AI_DIR,
      windowsHide: true,
      env: {
        ...process.env,
        AI_INTERNAL_TOKEN: QA.aiToken,
        API_INTERNAL_URL: `http://127.0.0.1:${QA.apiPort}`,
        API_SERVICE_KEY: QA.serviceKey,
        MODEL_AGENT: QA.model,
        MODEL_UTILITY: QA.model,
        AI_FAKE_MODE: 'false',
        LOG_LEVEL: 'warning',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  proc.stdout?.pipe(log)
  proc.stderr?.pipe(log)
  // Si la corrida se interrumpe, el servicio no queda vivo (se detiene por su PID).
  process.once('exit', () => detener(proc))
  try {
    await esperarSalud(`http://127.0.0.1:${QA.aiPort}/health`)
  } catch (e) {
    detener(proc)
    await teardownDb?.()
    throw e
  }
  return async () => {
    detener(proc)
    log.end()
    await teardownDb?.()
  }
}
