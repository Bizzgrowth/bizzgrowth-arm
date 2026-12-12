// Auditoría de dependencias de Python (apps/ai, apps/stt) que funciona igual en Linux, macOS y
// Windows: `uv export` a un archivo temporal y `pip-audit -r` sobre ese archivo (el script
// anterior usaba `/dev/stdin`, que no existe en Windows). Uso: node scripts/pip-audit.mjs apps/ai
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const app = process.argv[2]
if (!app) {
  console.error('Uso: node scripts/pip-audit.mjs <carpeta de la app Python>')
  process.exit(2)
}
const cwd = resolve(app)
const dir = mkdtempSync(join(tmpdir(), 'pip-audit-'))
const req = join(dir, 'requirements.txt')
const run = (args) => spawnSync('uv', args, { cwd, stdio: 'inherit' }).status ?? 1
try {
  const exported = run([
    'export',
    '--frozen',
    '--no-emit-project',
    '--no-hashes',
    '--format',
    'requirements-txt',
    '--output-file',
    req,
  ])
  if (exported !== 0) process.exit(exported)
  process.exitCode = run(['run', 'pip-audit', '--disable-pip', '--no-deps', '-r', req])
} finally {
  rmSync(dir, { recursive: true, force: true })
}
