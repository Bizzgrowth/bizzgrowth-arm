import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/*
 * SEC-04 / SEC-05 / 7.8 con el Caddy REAL de la imagen web.
 *
 * Cadena simulada en una red Docker propia con IPs fijas (como en un VPS real):
 *
 *   cliente A (.31) ─┐
 *   cliente B (.32) ─┴→ "Traefik" (.10, otro Caddy que pone X-Forwarded-For como Traefik)
 *                          → web (.20, imagen bajo prueba, CADDY_TRUSTED_PROXIES=.10/32)
 *                              → API simulada (eco de las cabeceras que recibe)
 *
 * Comprueba: la API recibe UNA sola IP, la del cliente real, sin importar lo que el cliente
 * escriba en X-Forwarded-For / X-Real-IP (también si se salta "Traefik"); /api/internal/* nunca
 * llega a la API (404 genérico); /healthz responde 200 vacío desde Caddy.
 *
 * La primera parte (texto del Caddyfile) corre siempre. La segunda, solo con la imagen:
 *   docker build -f infra/docker/Dockerfile.web -t arm-web:ip-test .
 *   CADDY_TEST_IMAGE=arm-web:ip-test npx vitest run tests/security/caddy-ip.docker.test.ts
 * Opcionales: CADDY_IP_TEST_SUBNET (por defecto 172.31.247.0/24), CURL_TEST_IMAGE
 * (curlimages/curl:8.17.0) y DOCKER_TEST_CLEANUP=0 (deja la red y los temporales: los
 * contenedores se van solos al detenerse, `--rm`).
 */

const run = promisify(execFile)
const CADDYFILE = path.resolve(import.meta.dirname, '../../../../infra/docker/Caddyfile')
const IMAGE = process.env.CADDY_TEST_IMAGE
const CURL = process.env.CURL_TEST_IMAGE ?? 'curlimages/curl:8.17.0'
const SUBNET = process.env.CADDY_IP_TEST_SUBNET ?? '172.31.247.0/24'
const CLEANUP = process.env.DOCKER_TEST_CLEANUP !== '0'
const NAME = `inmo-seg-caddy-ip-${process.pid}`
const NET = process.env.CADDY_IP_TEST_NETWORK ?? 'inmo-seg-caddy-ip-net'
const PREFIX = SUBNET.replace(/\.0\/24$/, '')
const IP = {
  traefik: `${PREFIX}.10`,
  web: `${PREFIX}.20`,
  a: `${PREFIX}.31`,
  b: `${PREFIX}.32`,
}

describe('Caddyfile: IP real, /api/internal y /healthz', () => {
  it('confía solo en los proxies configurados y reenvía {client_ip} a la API en todos los proxies', async () => {
    const text = await readFile(CADDYFILE, 'utf8')
    expect(text).toContain('trusted_proxies static {$CADDY_TRUSTED_PROXIES:private_ranges}')
    expect(text).toContain('trusted_proxies_strict')
    expect(text).toContain('header_up X-Forwarded-For {client_ip}')
    // Cada reverse_proxy hacia la API importa el fragmento (ninguno se queda con el XFF de Caddy).
    const toApi = text.match(/reverse_proxy \{\$API_UPSTREAM\}[^\n]*\n[^\n]*/g) ?? []
    expect(toApi.length).toBeGreaterThanOrEqual(6)
    for (const block of toApi) expect(block, block).toContain('import hacia_api')
  })

  it('/api/internal* responde 404 sin proxy y /healthz no cae en la SPA', async () => {
    const text = await readFile(CADDYFILE, 'utf8')
    expect(text).toMatch(/handle \/api\/internal\* \{[^}]*respond `[^`]*NOT_FOUND[^`]*` 404/s)
    expect(text).toMatch(/handle \/healthz \{[^}]*respond @spa_lista 200/s)
    expect(text).not.toMatch(/^\s*respond \/healthz/m)
  })
})

describe.skipIf(!IMAGE)('Caddy real: cadena Traefik → Caddy → API con dos clientes', () => {
  let stubDir: string

  /** Petición desde un "cliente" con IP fija (contenedor curl efímero en la red de prueba). */
  async function curl(
    from: string,
    url: string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: string; upstream: boolean }> {
    const args = ['run', '--rm', '--network', NET, '--ip', from, CURL, '-s', '-i', '-m', '10']
    for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`)
    args.push(url)
    const { stdout } = await run('docker', args)
    const [head = '', ...rest] = stdout.split(/\r?\n\r?\n/)
    const status = Number(/^HTTP\/[\d.]+ (\d+)/.exec(head)?.[1] ?? 0)
    return { status, body: rest.join('\n\n'), upstream: /^x-upstream: api/im.test(head) }
  }
  const viaTraefik = (from: string, p: string, h?: Record<string, string>) =>
    curl(from, `http://${IP.traefik}:8080${p}`, h)
  const direct = (from: string, p: string, h?: Record<string, string>) =>
    curl(from, `http://${IP.web}:8080${p}`, h)
  /** Lo que la API simulada recibió: `xff|x-real-ip|forwarded|ruta`. */
  const seen = (body: string) => {
    const [xff = '', real = '', fwd = '', p = ''] = body.trim().split('|')
    return { xff, real, fwd, path: p }
  }

  beforeAll(async () => {
    stubDir = await mkdtemp(path.join(tmpdir(), 'inmo-seg-caddy-ip-'))
    // mkdtemp crea la carpeta 0700 y los contenedores no corren como el usuario de la prueba.
    await chmod(stubDir, 0o755)
    // API simulada: devuelve las cabeceras de IP que le llegan y la ruta.
    await writeFile(
      path.join(stubDir, 'api.Caddyfile'),
      [
        '{',
        '\tadmin off',
        '\tauto_https off',
        '}',
        ':9000 {',
        '\theader X-Upstream api',
        '\trespond "{header.X-Forwarded-For}|{header.X-Real-IP}|{header.Forwarded}|{path}" 200',
        '}',
        '',
      ].join('\n'),
    )
    // "Traefik": proxy de borde sin proxies de confianza (como Traefik por defecto: reemplaza el
    // X-Forwarded-For del cliente por la IP del socket).
    await writeFile(
      path.join(stubDir, 'traefik.Caddyfile'),
      [
        '{',
        '\tadmin off',
        '\tauto_https off',
        '}',
        ':8080 {',
        `\treverse_proxy ${IP.web}:8080`,
        '}',
        '',
      ].join('\n'),
    )
    const exists = await run('docker', ['network', 'inspect', NET]).then(
      () => true,
      () => false,
    )
    if (!exists) await run('docker', ['network', 'create', '--subnet', SUBNET, NET])
    const caddy = (name: string, ip: string, config: string) =>
      run('docker', [
        'run',
        '-d',
        '--rm',
        '--name',
        name,
        '--network',
        NET,
        '--ip',
        ip,
        '-v',
        `${stubDir}:/stub:ro`,

        IMAGE as string,
        'caddy',
        'run',
        '--config',
        config,
        '--adapter',
        'caddyfile',
      ])
    await caddy(`${NAME}-api`, `${PREFIX}.40`, '/stub/api.Caddyfile')
    await caddy(`${NAME}-traefik`, IP.traefik, '/stub/traefik.Caddyfile')
    await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      `${NAME}-web`,
      '--network',
      NET,
      '--ip',
      IP.web,
      '-e',
      `API_UPSTREAM=${PREFIX}.40:9000`,
      '-e',
      `CADDY_TRUSTED_PROXIES=${IP.traefik}/32`,
      IMAGE as string,
    ])
    for (let i = 0; i < 30; i++) {
      const r = await viaTraefik(IP.a, '/healthz').catch(() => null)
      if (r?.status === 200) return
      await new Promise((res) => setTimeout(res, 500))
    }
    throw new Error('La cadena de prueba no arrancó')
  }, 120_000)

  afterAll(async () => {
    await run('docker', ['stop', '-t', '2', `${NAME}-web`, `${NAME}-traefik`, `${NAME}-api`]).catch(
      () => {},
    )
    if (CLEANUP) {
      await run('docker', ['network', 'rm', NET]).catch(() => {})
      if (stubDir) await rm(stubDir, { recursive: true, force: true })
    }
  }, 60_000)

  it('cada cliente llega a la API con SU IP, una sola, aunque invente cabeceras', async () => {
    const a = await viaTraefik(IP.a, '/api/v1/ping')
    const b = await viaTraefik(IP.b, '/api/v1/ping')
    expect(a.upstream && b.upstream).toBe(true)
    expect(seen(a.body)).toEqual({ xff: IP.a, real: '', fwd: '', path: '/v1/ping' })
    expect(seen(b.body).xff).toBe(IP.b)

    const forged = await viaTraefik(IP.a, '/api/v1/ping', {
      'X-Forwarded-For': '1.2.3.4',
      'X-Real-IP': '5.6.7.8',
      Forwarded: 'for=9.9.9.9',
    })
    expect(seen(forged.body)).toEqual({ xff: IP.a, real: '', fwd: '', path: '/v1/ping' })
  }, 60_000)

  it('saltándose "Traefik" (conexión directa a Caddy) el X-Forwarded-For del cliente no cuenta', async () => {
    const r = await direct(IP.b, '/api/v1/ping', { 'X-Forwarded-For': '1.2.3.4, 10.0.0.1' })
    expect(seen(r.body).xff).toBe(IP.b)
  }, 30_000)

  it('solo el proxy configurado es de confianza: otro vecino de la red no puede fijar la IP', async () => {
    // Un contenedor vecino (.11, misma red que "Traefik" pero fuera de CADDY_TRUSTED_PROXIES)
    // que habla directo con Caddy no puede hacerse pasar por otro cliente.
    const chain = await run('docker', [
      'run',
      '--rm',
      '--network',
      NET,
      '--ip',
      IP.traefik.replace(/\.10$/, '.11'),
      CURL,
      '-s',
      '-m',
      '10',
      '-H',
      'X-Forwarded-For: 1.2.3.4',
      `http://${IP.web}:8080/api/v1/ping`,
    ])
    // .11 no es de confianza (solo .10/32): su cabecera se ignora.
    expect(seen(chain.stdout).xff).toBe(IP.traefik.replace(/\.10$/, '.11'))
  }, 60_000)

  it('SEC-05: /api/internal/* nunca llega a la API (404 genérico), con trucos de ruta', async () => {
    for (const p of [
      '/api/internal/bot/get-lead-context?tenant_id=x&phone=1',
      '/api/internal',
      '/api/internal/',
      '/api/INTERNAL/bot/get-lead-context',
      '/api/Internal/bot/x',
      '/api/internal%2Fbot/x',
      '/api/%69nternal/bot/x',
      '/api/./internal/bot/x',
      '/api//internal/bot/x',
      '/api/v1/../internal/bot/x',
    ]) {
      const r = await viaTraefik(IP.a, p)
      if (r.upstream) {
        // Si alguna variante llegara a la API, nunca puede ser una ruta /internal.
        // (decodificada: Hono decodifica %xx al enrutar).
        const reached = decodeURIComponent(seen(r.body).path).toLowerCase()
        expect(reached, p).not.toMatch(/^\/+(?:\.\/)*internal/)
      } else {
        expect(r.status, p).toBe(404)
        expect(JSON.parse(r.body), p).toEqual({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
        })
      }
    }
    // Todo lo que empieza por /api/internal se corta; el resto de /api sí llega.
    expect((await viaTraefik(IP.a, '/api/internalidad')).upstream).toBe(false)
    expect((await viaTraefik(IP.a, '/api/v1/internal')).upstream).toBe(true)
  }, 120_000)

  it('7.8: /healthz responde 200 vacío desde Caddy (no el index.html) y no va a la API', async () => {
    const r = await viaTraefik(IP.a, '/healthz')
    expect(r.status).toBe(200)
    expect(r.upstream).toBe(false)
    expect(r.body).toBe('')
    const spa = await viaTraefik(IP.a, '/login')
    expect(spa.body).toContain('<!doctype html')
  }, 30_000)
})
