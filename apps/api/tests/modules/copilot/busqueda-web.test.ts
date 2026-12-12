import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  cleanHtml,
  PAGE_MAX_BYTES,
  PAGE_TEXT_CHARS,
  pickHits,
  readPage,
  SearchUnavailable,
  searchWeb,
} from '../../../src/modules/copilot/actions/web-fetch'
import { sourcesBlock } from '../../../src/modules/copilot/actions/web-search'
import { webhookNet } from '../../../src/modules/webhooks-out/ssrf'

/*
 * búsqueda en internet del copiloto: anti-SSRF de la lectura de páginas (localhost, 10.x,
 * 169.254, IPv6 local, DNS que resuelve a privada y REDIRECCIÓN a una privada), limpieza del HTML,
 * recorte de tamaño y el cliente del SearXNG propio (simulado). Sin internet: el DNS se simula y el
 * único servidor real es uno local de la prueba (con la excepción de desarrollo `allowLocal`).
 */

const strict = { allowLocal: false }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('anti-SSRF de las páginas', () => {
  it.each([
    'http://localhost/',
    'https://localhost/',
    'https://127.0.0.1/',
    'https://10.1.2.3/precios',
    'https://172.20.0.5/', // red de Docker (la base, Redis, la IA…)
    'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data/', // metadatos de la nube
    'https://[::1]/',
    'https://[fe80::1]/',
    'https://[fd00::1]/',
    'https://[::ffff:10.0.0.1]/', // IPv4 privada dentro de una IPv6
    'https://db/', // nombre de la red interna
    'https://searxng:8080/', // el propio buscador
    'file:///etc/passwd',
    'ftp://ejemplo.co/',
  ])('rechaza %s sin consultar el DNS ni conectar', async (url) => {
    const resolve = vi.spyOn(webhookNet, 'resolve')
    expect(await readPage(url, strict)).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('rechaza un dominio público que resuelve a una IP privada', async () => {
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.7', family: 4 },
    ])
    expect(await readPage('https://trampa.example/', strict)).toBeNull()
  })
})

describe('redirecciones y tamaño (servidor local de la prueba)', () => {
  let server: Server
  let base = ''
  const big = `<html><body><main><p>${'Precio del metro cuadrado en Chía. '.repeat(40_000)}</p></main></body></html>`
  const local = { allowLocal: true }

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/a-privada') {
        res.writeHead(302, { location: 'https://10.0.0.5/interno' })
        res.end()
      } else if (req.url === '/a-metadatos') {
        res.writeHead(301, { location: 'http://169.254.169.254/latest/meta-data/' })
        res.end()
      } else if (req.url === '/a-buena') {
        res.writeHead(302, { location: '/buena' })
        res.end()
      } else if (req.url === '/grande') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(big)
      } else if (req.url === '/imagen') {
        res.writeHead(200, { 'content-type': 'image/png' })
        res.end(Buffer.alloc(100))
      } else {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(
          '<html><head><title>x</title></head><body><p>El m² en Chía ronda los 5,6 millones de pesos según la zona y el estrato.</p></body></html>',
        )
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()))
  })

  it('sigue una redirección segura y lee el texto', async () => {
    expect(await readPage(`${base}/a-buena`, local)).toContain('5,6 millones')
  })

  it('una redirección a una IP privada o a los metadatos se corta', async () => {
    expect(await readPage(`${base}/a-privada`, local)).toBeNull()
    expect(await readPage(`${base}/a-metadatos`, local)).toBeNull()
  })

  it('en producción (sin la excepción local) ni el servidor local se alcanza', async () => {
    expect(await readPage(`${base}/buena`, strict)).toBeNull()
  })

  it('recorta una página enorme (bytes leídos y texto)', async () => {
    expect(big.length).toBeGreaterThan(PAGE_MAX_BYTES)
    const text = await readPage(`${base}/grande`, local)
    expect(text).not.toBeNull()
    expect(text?.length).toBeLessThanOrEqual(PAGE_TEXT_CHARS + 1)
  })

  it('lo que no es HTML ni texto no se lee', async () => {
    expect(await readPage(`${base}/imagen`, local)).toBeNull()
  })
})

describe('limpieza del HTML (solo texto)', () => {
  it('quita scripts, estilos, comentarios, menús, pies y etiquetas; decodifica entidades', () => {
    const html = `<html><head><title>T</title><style>p{color:red}</style></head><body>
      <nav>Inicio | Contacto</nav><header>Logo</header>
      <script>window.robar()</script><!-- comentario oculto -->
      <h1>Precio del m&sup2; en Ch&iacute;a</h1><p>Promedio &#36;5.600.000 &amp; sube&nbsp;cada a&ntilde;o.</p>
      <footer>© Sitio</footer></body></html>`
    const text = cleanHtml(html)
    expect(text).toContain('Precio del m² en Chía')
    expect(text).toContain('Promedio $5.600.000 & sube cada año.')
    for (const gone of [
      'robar',
      'color:red',
      'comentario',
      'Inicio | Contacto',
      'Logo',
      '© Sitio',
      '<',
    ]) {
      expect(text).not.toContain(gone)
    }
  })

  it('con <main> o <article> largo, solo ese contenido', () => {
    const html = `<div>Publicidad lateral</div><article><p>${'Dato útil del mercado. '.repeat(30)}</p></article>`
    const text = cleanHtml(html)
    expect(text).toContain('Dato útil del mercado.')
    expect(text).not.toContain('Publicidad')
  })

  it('quita caracteres invisibles y de control (texto oculto para la IA)', () => {
    const text = cleanHtml('<p>Hola​‮ mundo\u0007 fin﻿</p>')
    expect(text).toBe('Hola mundo fin')
  })

  it('recorta al tope de caracteres', () => {
    const text = cleanHtml(`<p>${'a'.repeat(10_000)}</p>`, 100)
    expect(text).toHaveLength(101)
    expect(text.endsWith('…')).toBe(true)
  })
})

describe('SearXNG propio (simulado)', () => {
  const results = {
    results: [
      { url: 'https://www.aptologia.com/m2/chia', title: 'm² en Chía', content: 'El m² en Chía…' },
      { url: 'https://www.aptologia.com/m2/chia', title: 'repetido', content: '' },
      { url: 'https://aptologia.com/otra', title: 'mismo dominio', content: '' },
      { url: 'javascript:alert(1)', title: 'malo', content: '' },
      { url: 'https://zonario.co/chia', title: 'Proyectos', content: '33 proyectos' },
      { url: 'https://metrocuadrado.com/chia', title: 'M2', content: '' },
      { url: 'https://ciencuadras.com/chia', title: 'CC', content: '' },
      { url: 'https://fincaraiz.com.co/chia', title: 'FR', content: '' },
      { url: 'https://dalainmobiliaria.co/blog', title: 'Blog', content: '' },
    ],
  }

  it('pide JSON y devuelve hasta 5 resultados http(s), sin repetidos y con dominios distintos', async () => {
    const f = fakeFetch(() => jsonResponse(results))
    const hits = await searchWeb(f.fetch, 'http://searxng:8080', 'precio m2 Chía')
    const url = new URL(f.calls[0]?.url ?? '')
    expect(url.pathname).toBe('/search')
    expect(url.searchParams.get('format')).toBe('json')
    expect(url.searchParams.get('q')).toBe('precio m2 Chía')
    expect(hits).toHaveLength(5)
    expect(new Set(hits.map((h) => h.domain)).size).toBe(5)
    expect(hits.map((h) => h.url)).not.toContain('javascript:alert(1)')
    expect(hits[0]).toMatchObject({ domain: 'aptologia.com', snippet: 'El m² en Chía…' })
  })

  it('caído, con error o con algo que no es JSON = SearchUnavailable', async () => {
    const down = fakeFetch(() => {
      throw new TypeError('fetch failed')
    })
    await expect(searchWeb(down.fetch, 'http://searxng:8080', 'x')).rejects.toBeInstanceOf(
      SearchUnavailable,
    )
    const error = fakeFetch(() => jsonResponse({ error: 'x' }, 502))
    await expect(searchWeb(error.fetch, 'http://searxng:8080', 'x')).rejects.toBeInstanceOf(
      SearchUnavailable,
    )
    const html = fakeFetch(() => new Response('<html>limitador</html>', { status: 200 }))
    await expect(searchWeb(html.fetch, 'http://searxng:8080', 'x')).rejects.toBeInstanceOf(
      SearchUnavailable,
    )
  })

  it('pickHits tolera respuestas raras', () => {
    expect(pickHits(null)).toEqual([])
    expect(pickHits({ results: 'x' })).toEqual([])
  })

  it('la lista de fuentes la arma el servidor: dominio + enlace', () => {
    const block = sourcesBlock([
      { url: 'https://zonario.co/chia', domain: 'zonario.co', title: '', snippet: '' },
    ])
    expect(block).toBe('Fuentes:\n1. zonario.co — https://zonario.co/chia')
  })
})
