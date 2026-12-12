import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/*
 * blindaje de Caddy (lo que ve Internet antes de la API). No revela el software, no
 * entrega el index.html de la SPA por archivos ocultos ni por archivos que no existen, corta
 * cuerpos grandes en las rutas sin sesión y responde sus propios errores sin detalles.
 *
 * La primera parte (texto del Caddyfile) corre siempre. La segunda levanta la imagen web REAL
 * con el Caddyfile del repositorio montado y la API APAGADA (así se ven los errores del proxy):
 *   CADDY_TEST_IMAGE=arm-web:local npx vitest run tests/security/caddy-hardening.docker.test.ts
 * (opcional CADDY_HARDENING_PORT, por defecto 18166 en 127.0.0.1).
 */
const run = promisify(execFile)
const CADDYFILE = path.resolve(import.meta.dirname, '../../../../infra/docker/Caddyfile')
const ROBOTS = path.resolve(import.meta.dirname, '../../../web/public/robots.txt')
const IMAGE = process.env.CADDY_TEST_IMAGE
const PORT = Number(process.env.CADDY_HARDENING_PORT ?? 18166)
const NAME = `inmo-blindaje-caddy-test-${process.pid}`

describe('Caddyfile: reglas de blindaje presentes', () => {
  it('quita Server/X-Powered-By/Via, limita cabeceras lentas y corta cuerpos sin sesión', async () => {
    const text = await readFile(CADDYFILE, 'utf8')
    for (const rule of ['-Server', '-X-Powered-By', '-Via']) expect(text).toContain(rule)
    expect(text).toMatch(/timeouts \{\s+read_header 15s\s+idle 2m\s+\}/)
    expect(text).toContain('max_header_size 32KB')
    expect(text).toMatch(/@api_sin_sesion path \/api\/public\/\* \/api\/auth\/\*/)
    expect(text).toMatch(/handle @api_sin_sesion \{\s+request_body \{\s+max_size 1MB/)
    expect(text).toContain('handle_errors {')
    // Sin listado de directorios en ningún `file_server`.
    expect(text).not.toMatch(/\bbrowse\b/)
  })
})

describe.skipIf(!IMAGE)('Caddy real (imagen web) con la API apagada', () => {
  const base = `http://127.0.0.1:${PORT}`
  const get = (p: string, init: RequestInit = {}) =>
    fetch(`${base}${p}`, { redirect: 'manual', ...init })

  beforeAll(async () => {
    await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      NAME,
      '-p',
      `127.0.0.1:${PORT}:8080`,
      '-e',
      'API_UPSTREAM=127.0.0.1:9',
      '-v',
      `${CADDYFILE}:/etc/caddy/Caddyfile:ro`,
      // El respaldo estático del repositorio (la imagen puede traer uno anterior).
      '-v',
      `${ROBOTS}:/srv/robots.txt:ro`,
      IMAGE as string,
    ])
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${base}/healthz`)).ok) return
      } catch {
        // todavía arrancando
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error('Caddy no arrancó')
  }, 60_000)

  afterAll(async () => {
    // `--rm`: al detenerlo, Docker lo retira solo.
    await run('docker', ['stop', '-t', '1', NAME]).catch(() => {})
  })

  it('Robots e IA sin identificar → 403; con From, buscadores y vistas previas sí entran', async () => {
    // Caddy confía en la red de Docker como proxy: la IP real (pública) va en X-Forwarded-For.
    const as = (ua: string, extra: Record<string, string> = {}) => ({
      headers: { 'user-agent': ua, 'x-forwarded-for': '203.0.113.7', ...extra },
    })
    for (const ua of [
      'curl/8.5.0',
      'python-requests/2.32',
      'Scrapy/2.11',
      // rastreo masivo sin recomendaciones y agentes sin nombre propio siguen fuera.
      'CCBot/2.0 (https://commoncrawl.org/faq/)',
      'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)',
      'anthropic-ai',
      'Mozilla/5.0 (compatible; Diffbot/0.1; +http://www.diffbot.com)',
      'node-fetch/1.0',
      'HeadlessChrome/131.0',
    ]) {
      const res = await get('/', as(ua))
      expect(res.status, ua).toBe(403)
      expect(await res.text(), ua).toContain('cabecera From')
    }
    // Identificado con From (correo del responsable): entra.
    expect((await get('/', as('curl/8.5.0', { from: 'investigador@ejemplo.co' }))).status).toBe(200)
    // Navegadores, buscadores, vistas previas de enlaces y los buscadores y asistentes de
    // IA que se identifican con nombre y URL pública: entran sin From (User-Agent reales).
    for (const ua of [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)',
      'Mozilla/5.0 (compatible; Google-Site-Verification/1.0)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0 Safari/537.36 Edg/100.0 MicrosoftPreview/2.0 +https://aka.ms/MicrosoftPreview',
      'WhatsApp/2.24.1 A',
      'facebookexternalhit/1.1',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0.6045.214 Safari/537.36',
      'DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; MistralAI-User/1.0; +https://docs.mistral.ai/robots)',
    ]) {
      const res = await get('/', as(ua))
      expect(res.status, ua).toBe(200)
      await res.arrayBuffer()
    }
    // El archivo de clave de IndexNow se lee sin identificarse (lo responde la API: aquí, caída).
    expect((await get(`/${'a'.repeat(32)}.txt`, as('curl/8.5.0'))).status).not.toBe(403)
    // La política se puede leer sin identificarse; webhooks y API con llave no se tocan.
    expect((await get('/robots.txt', as('curl/8.5.0'))).status).toBe(200)
    expect((await get('/api/v1/properties', as('python-requests/2.32'))).status).not.toBe(403)
    expect((await get('/api/webhooks/meta', as('curl/8.5.0'))).status).not.toBe(403)
  })

  it('archivos y carpetas ocultas: 404 vacío, nunca el index.html de la SPA', async () => {
    const hidden = `/${'.'}git`
    for (const p of [
      '/.env',
      '/.env.production',
      `${hidden}/HEAD`,
      `${hidden}/config`,
      '/.aws/credentials',
      '/carpeta/.htpasswd',
      '/.DS_Store',
      '/.well-known/otra-cosa',
    ]) {
      const res = await get(p)
      expect(res.status, p).toBe(404)
      expect(await res.text(), p).toBe('')
      expect(res.headers.get('cache-control'), p).toBe('no-store')
    }
  })

  it('archivos que no existen en el build: 404 (sondas de escáneres y mapas de fuente)', async () => {
    for (const p of [
      '/package.json',
      '/composer.json',
      '/wp-login.php',
      '/backup.zip',
      '/dump.sql',
      '/index.html.map',
      '/assets/app.js.map',
      '/config.yml',
      '/server-status.txt',
    ]) {
      const res = await get(p)
      expect(res.status, p).toBe(404)
      expect(await res.text(), p).not.toContain('<html')
    }
  })

  it('la SPA y las páginas públicas siguen respondiendo', async () => {
    for (const p of ['/', '/login', '/dashboard', '/settings/api', '/publica-con-nosotros']) {
      const res = await get(p)
      expect(res.status, p).toBe(200)
      expect(res.headers.get('content-type'), p).toContain('text/html')
      await res.arrayBuffer()
    }
    for (const p of ['/favicon.svg', '/sw.js', '/theme-init.js', '/site.webmanifest']) {
      const res = await get(p)
      expect(res.status, p).toBe(200)
      await res.arrayBuffer()
    }
    // El panel y el acceso responden noindex; el portal no.
    expect((await get('/login')).headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect((await get('/')).headers.get('x-robots-tag')).toBeNull()
  })

  it('El inicio con la API caída es portal.html (200, la CSP de la SPA, indexable)', async () => {
    for (const p of ['/', '/?city=Bogot%C3%A1']) {
      const res = await get(p)
      expect(res.status, p).toBe(200)
      expect(res.headers.get('x-robots-tag'), p).toBeNull()
      expect(res.headers.get('cache-control'), p).toBe('no-cache')
      const spa = (await get('/terms')).headers.get('content-security-policy')
      expect(res.headers.get('content-security-policy'), p).toBe(spa)
      const html = await res.text()
      expect(html, p).toContain('data-prerender="/"')
    }
  })

  it('La clave de IndexNow va a la API; otros .txt inexistentes siguen en 404 de Caddy', async () => {
    // API caída → error del proxy (no el 404 vacío de archivo inexistente ni el index.html).
    const key = await get(`/${'0123456789abcdef'.repeat(2)}.txt`)
    expect(key.status).toBeGreaterThanOrEqual(500)
    expect(await key.text()).not.toContain('<html')
    const other = await get('/notas-privadas.txt')
    expect(other.status).toBe(404)
    expect(await other.text()).toBe('')
  })

  it('ninguna respuesta (tampoco los errores del proxy) identifica el software', async () => {
    for (const p of ['/', '/login', '/.env', '/api/health', '/api/auth/config', '/assets/x.js']) {
      const res = await get(p)
      for (const h of ['server', 'via', 'x-powered-by']) {
        expect(res.headers.get(h), `${p} ${h}`).toBeNull()
      }
      expect(res.headers.get('x-content-type-options'), p).toBe('nosniff')
      expect(res.headers.get('strict-transport-security'), p).toContain('max-age=63072000')
      await res.arrayBuffer()
    }
  })

  it('API inalcanzable: el mismo sobre de error, sin detalles del fallo', async () => {
    const res = await get('/api/v1/properties')
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Servicio no disponible. Intenta de nuevo' },
    })
  })

  it('robots.txt con la API caída: el respaldo estático (lista blanca, sin mapa de rutas)', async () => {
    const res = await get('/robots.txt')
    expect(res.status).toBe(200)
    const txt = await res.text()
    expect(txt).toContain('User-agent: *')
    const lines = txt.split('\n')
    // Grupo general: una sola regla de cierre; otro grupo cierra el rastreo masivo.
    const general = lines.slice(
      lines.indexOf('User-agent: *'),
      lines.indexOf('', lines.indexOf('User-agent: *')),
    )
    expect(general.filter((l) => l.startsWith('Disallow:'))).toEqual(['Disallow: /'])
    expect(txt).toContain('User-agent: CCBot')
    expect(txt).toContain('Allow: /p/')
  })

  it('rutas sin sesión: un cuerpo de más de 1 MB se corta en el proxy (413)', async () => {
    const big = new Uint8Array(1_100_000).fill(0x41)
    for (const p of ['/api/public/portal/partner-requests', '/api/auth/sign-in/email']) {
      const res = await get(p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: big,
      })
      expect(res.status, p).toBe(413)
      expect(((await res.json()) as { error: { code: string } }).error.code, p).toBe(
        'PAYLOAD_TOO_LARGE',
      )
    }
  })
})
