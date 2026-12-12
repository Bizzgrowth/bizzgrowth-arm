import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { infraReportSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'

/*
 * `scripts/vigilar.sh --json`: el reporte que la vigilancia manda a la API cumple el
 * contrato (`infraReportSchema`) y lleva las medidas del servidor (disco, memoria, respaldos) y el
 * estado de cada servicio. Se ejecuta con `curl`, `docker` y `df` de mentira (carpeta temporal en
 * el PATH): no toca Docker ni la red.
 */

const SCRIPT = path.resolve(__dirname, '../../../../scripts/vigilar.sh')
const NOW = Math.floor(Date.now() / 1000)

function stubs(opts: { externalState: string; apiDown?: boolean }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'vigilar-'))
  const bin = path.join(dir, 'bin')
  mkdirSync(bin)
  const write = (name: string, body: string) => {
    const f = path.join(bin, name)
    writeFileSync(f, `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(f, 0o755)
  }
  write(
    'curl',
    `case "$*" in
  *healthz*) printf '200' ;;
  *api/health*) printf '{"status":"ok","db":"ok"}\\n${opts.apiDown ? '502' : '200'}' ;;
esac`,
  )
  write(
    'df',
    `printf 'S.ficheros 1024-blocks Usado Disponible Capacidad Montado\\n/dev/a 100 91 9 91%% /\\n'`,
  )
  write('hostname', 'echo bizz')
  write(
    'docker',
    `case "$*" in
  "ps -q"*service=api*) echo api123 ;;
  "ps -q"*service=respaldos*) echo resp123 ;;
  "ps -q"*service=respaldo-externo*) echo ext123 ;;
  "ps -q"*service=db*) echo db123 ;;
  "ps -a"*)
    for s in db api media web respaldos redis; do echo "$s|running|Up 3 hours (healthy)"; done
    echo "respaldo-externo|running|Up 3 hours (healthy)" ;;
  "exec api123 wget"*) echo '{"status":"ok","db":"ok","jobs":"ok","redis":"ok"}' ;;
  "exec resp123 cat"*) echo ${NOW - 3 * 3600} ;;
  "exec ext123 respaldo-externo estado") echo '${opts.externalState}' ;;
  *) exit 1 ;;
esac`,
  )
  return bin
}

function run(opts: Parameters<typeof stubs>[0]) {
  const bin = stubs(opts)
  const mem = path.join(path.dirname(bin), 'meminfo')
  writeFileSync(mem, 'MemTotal:       1000000 kB\nMemAvailable:    250000 kB\n')
  const res = spawnSync('bash', [SCRIPT, '--json'], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      VIGILAR_URL: 'http://web.test',
      VIGILAR_MEMINFO: mem,
    },
    encoding: 'utf8',
  })
  const json =
    res.stdout
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .at(-1) ?? ''
  return { status: res.status, stdout: res.stdout, report: JSON.parse(json) as unknown }
}

// Lanza el script real con bash: en Windows (Git Bash) cada corrida tarda ~15 s, no los 5 s por
// defecto de Vitest.
describe('scripts/vigilar.sh --json', { timeout: 60_000 }, () => {
  it('arma el reporte de la API: servicios, disco, memoria, respaldos y respaldo externo sin configurar', () => {
    const { status, report } = run({
      externalState: 'estado=sin-configurar ultimo_ok=0 falta=bucket',
    })
    expect(status).toBe(0)
    const parsed = infraReportSchema.parse(report)
    expect(parsed.host).toBe('bizz')
    expect(parsed.metrics.diskPercent).toBe(91)
    expect(parsed.metrics.memoryPercent).toBe(75)
    expect(parsed.metrics.backupAgeHours).toBeCloseTo(3, 0)
    expect(parsed.metrics.externalBackup).toEqual({ configured: false })
    const keys = parsed.checks.map((c) => c.key)
    expect(keys).toContain('servicio:api')
    expect(keys).toContain('servicio:redis')
    expect(parsed.checks.every((c) => c.ok)).toBe(true)
  })

  it('con el respaldo externo configurado manda su antigüedad', () => {
    const lastOk = NOW - 5 * 3600
    const { report } = run({ externalState: `estado=configurado ultimo_ok=${lastOk} error=` })
    const parsed = infraReportSchema.parse(report)
    expect(parsed.metrics.externalBackup?.configured).toBe(true)
    expect(parsed.metrics.externalBackup?.ageHours).toBeCloseTo(5, 0)
  })

  it('la API caída es un chequeo fallido y el script sale con el reporte igual', () => {
    const { report } = run({ externalState: 'estado=sin-configurar ultimo_ok=0', apiDown: true })
    const parsed = infraReportSchema.parse(report)
    const api = parsed.checks.find((c) => c.key === 'api')
    expect(api?.ok).toBe(false)
    expect(api?.summary).toContain('502')
  })
})
