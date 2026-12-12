import { afterEach, describe, expect, it, vi } from 'vitest'
import { parsePreview } from '../../../src/modules/inbox-messages/link-preview'
import { safeFetch } from '../../../src/modules/inbox-messages/safe-fetch'
import { webhookNet } from '../../../src/modules/webhooks-out/ssrf'

/*
 * vista previa de enlaces: solo texto del HTML (título, descripción, sitio, imagen) y
 * protección SSRF estricta: nada de la red interna, metadatos de la nube, IP privadas por DNS,
 * puertos raros, credenciales en la URL ni http plano. Sin red real: el DNS se simula y los
 * destinos privados se rechazan ANTES de conectar.
 */

const policy = { allowLocal: false }
const opts = { policy, maxBytes: 1024, timeoutMs: 500, accept: 'text/html' }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SSRF de la vista previa', () => {
  it.each([
    'http://example.com/', // http plano
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data/', // metadatos de la nube
    'https://10.0.0.5/',
    'https://[::1]/',
    'https://[fd00::1]/',
    'https://localhost/',
    'https://db.internal/',
    'https://postgres/', // nombre sin punto (red de Docker)
    'https://user:clave@example.com/',
    'https://example.com:5432/', // puerto que no es 443
    'file:///etc/passwd',
    'gopher://example.com/',
  ])('rechaza %s sin conectar', async (url) => {
    const resolve = vi.spyOn(webhookNet, 'resolve')
    expect(await safeFetch(url, opts)).toBeNull()
    // Lo que se rechaza por la forma ni siquiera consulta el DNS.
    if (!url.includes(':5432')) expect(resolve).not.toHaveBeenCalled()
  })

  it('rechaza un dominio público que RESUELVE a una IP privada (DNS rebinding)', async () => {
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.1.10', family: 4 },
    ])
    expect(await safeFetch('https://trampa.example/', opts)).toBeNull()
  })
})

describe('lectura del HTML (solo texto)', () => {
  it('og:title, og:description, og:site_name y og:image absoluta; sin etiquetas ni scripts', () => {
    const html = `<html><head>
      <meta property="og:title" content="Apartamento &amp; terraza <b>nuevo</b>">
      <meta content="Vista a la sabana" property="og:description">
      <meta property="og:site_name" content="ARM">
      <meta property="og:image" content="/img/portada.jpg">
      <script>alert(1)</script></head></html>`
    const p = parsePreview(html, 'https://horizonte.example/p/1')
    expect(p).toMatchObject({
      title: 'Apartamento & terraza nuevo',
      description: 'Vista a la sabana',
      siteName: 'ARM',
      image: 'https://horizonte.example/img/portada.jpg',
    })
  })

  it('sin `og:` usa <title> y el dominio como sitio', () => {
    const p = parsePreview('<title>Inicio</title>', 'https://www.ejemplo.co/')
    expect(p).toMatchObject({
      title: 'Inicio',
      siteName: 'ejemplo.co',
      description: null,
      image: null,
    })
  })
})
