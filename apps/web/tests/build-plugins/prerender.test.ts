import { describe, expect, it } from 'vitest'
import {
  composeDocument,
  eagerIslands,
  PRERENDER_ROUTES,
  siteUrl,
  withAbsoluteOgImage,
} from '../../build-plugins/prerender'
import { composePublicHtml } from '../../build-plugins/public-shell'

const SHELL = `<!doctype html>
<html lang="es">
  <head>
    <meta name="description" content="Por defecto" />
    <meta property="og:image" content="/img/og.jpg" />
    <title>Por defecto</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`

describe('pre-render', () => {
  it('mete el HTML en #root con la marca de la ruta, título, descripción y canonical', () => {
    const html = composeDocument(SHELL, {
      url: '/terms',
      html: '<main><h1>Términos</h1></main>',
      title: 'Términos & condiciones',
      description: 'Uso de "la plataforma"',
      css: ['/assets/terms.css'],
      js: ['/assets/terms.js'],
      canonical: 'https://arm.example.com/terms',
    })
    expect(html).toContain(
      '<div id="root" data-prerender="/terms"><main><h1>Términos</h1></main></div>',
    )
    expect(html).toContain('<title>Términos &amp; condiciones</title>')
    expect(html).toContain('<meta name="description" content="Uso de &quot;la plataforma&quot;"')
    expect(html).toContain('<link rel="canonical" href="https://arm.example.com/terms">')
    expect(html).toContain('<link rel="stylesheet" crossorigin href="/assets/terms.css">')
    expect(html).toContain('<link rel="modulepreload" crossorigin href="/assets/terms.js">')
    // Sin scripts en línea (CSP `script-src 'self'`).
    expect(html).not.toMatch(/<script>(?!<\/script>)/)
  })

  it('entrada diferida tras load, módulos y fuentes precargados sin bloquear', () => {
    const shell = SHELL.replace(
      '</head>',
      '<script type="module" crossorigin src="/assets/index-A.js"></script>\n<link rel="modulepreload" crossorigin href="/assets/react-B.js">\n</head>',
    )
    const html = composeDocument(shell, {
      url: '/',
      html: '<main>Portal</main>',
      css: [],
      js: ['/assets/route-C.js'],
      fonts: ['/assets/newsreader.woff2'],
      deferEntry: true,
    })
    // Los módulos NO van en el <head>; los pide entry-defer.js tras el primer pintado.
    expect(html).toContain(
      '<script type="module" src="/entry-defer.js" data-entry="/assets/index-A.js" data-preload="/assets/react-B.js"></script>',
    )
    expect(html).not.toContain('src="/assets/index-A.js"')
    expect(html).not.toContain('rel="modulepreload"')
    expect(html).toContain(
      '<link rel="preload" as="font" type="font/woff2" href="/assets/newsreader.woff2" crossorigin>',
    )
  })

  it('página pública no indexable → <meta name="robots" noindex> y sin canonical', () => {
    const html = composeDocument(SHELL, {
      url: '/guardados',
      html: '<main>Guardados</main>',
      css: [],
      js: [],
      noindex: true,
    })
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">')
    expect(html).not.toContain('rel="canonical"')
  })

  it('sin URL del sitio no publica canonical (uno relativo no sirve)', () => {
    const html = composeDocument(SHELL, { url: '/', html: 'x', css: [], js: [] })
    expect(html).not.toContain('rel="canonical"')
  })

  it('falla si index.html no tiene el contenedor vacío', () => {
    expect(() =>
      composeDocument('<html><body><div id="app"></div></body></html>', {
        url: '/',
        html: 'x',
        css: [],
        js: [],
      }),
    ).toThrow(/root/)
  })

  it('URL del sitio: vacía = relativa; con dominio, origen sin barra final', () => {
    expect(siteUrl({})).toBe('')
    expect(siteUrl({ VITE_PUBLIC_SITE_URL: '  ' })).toBe('')
    expect(siteUrl({ VITE_PUBLIC_SITE_URL: 'https://arm.example.com/' })).toBe(
      'https://arm.example.com',
    )
    expect(() => siteUrl({ VITE_PUBLIC_SITE_URL: 'javascript:alert(1)' })).toThrow()
  })

  it('og:image absoluta solo si hay URL del sitio', () => {
    expect(withAbsoluteOgImage(SHELL, '')).toContain('content="/img/og.jpg"')
    expect(withAbsoluteOgImage(SHELL, 'https://x.co')).toContain(
      'content="https://x.co/img/og.jpg"',
    )
  })

  it('pre-renderiza las páginas públicas estáticas y los esqueletos de /p/*, nunca el panel', () => {
    // Sin `/inmobiliarias` (landing de planes retirada).
    expect(PRERENDER_ROUTES.filter((r) => !r.shell).map((r) => r.url)).toEqual([
      '/',
      '/publica-con-nosotros',
      '/terms',
      '/privacy',
      '/aviso-de-privacidad',
      '/transmision-de-datos',
      '/guardados',
    ])
    // `/guardados` es pública pero no indexable.
    expect(PRERENDER_ROUTES.filter((r) => r.noindex).map((r) => r.url)).toEqual(['/guardados'])
    // catálogo y ficha son ESQUELETOS que completa la API (no se sirven en una ruta).
    expect(PRERENDER_ROUTES.filter((r) => r.shell).map((r) => r.file)).toEqual([
      'catalogo.html',
      'ficha.html',
    ])
    expect(PRERENDER_ROUTES.map((r) => r.file)).not.toContain('index.html')
  })

  it('el esqueleto se marca con data-shell (no se hidrata) y solo precarga islas eager', () => {
    const html = composeDocument(SHELL, {
      url: '/ficha.html',
      html: '<main>x</main>',
      css: [],
      js: [],
      shellKind: 'property',
    })
    expect(html).toContain('<div id="root" data-shell="property"><main>x</main></div>')
    expect(
      eagerIslands(['theme-toggle', 'portal-results', 'portal-search', 'theme-toggle']),
    ).toEqual(['theme-toggle', 'portal-search'])
  })

  it('public.html arranca la entrada pública con su CSS y sus módulos', () => {
    const index = [
      '<html><head><script type="module" crossorigin src="/assets/index-A.js"></script>',
      '<link rel="modulepreload" crossorigin href="/assets/router-B.js">',
      '<link rel="stylesheet" crossorigin href="/assets/index-C.css">',
      '</head><body><div id="root"></div></body></html>',
    ].join('\n')
    const html = composePublicHtml(index, {
      entry: 'assets/public-D.js',
      imports: ['assets/react-E.js'],
      css: ['assets/styles-F.css'],
    })
    expect(html).toContain('<script type="module" crossorigin src="/assets/public-D.js"></script>')
    expect(html).not.toContain('index-A.js')
    expect(html).not.toContain('router-B.js')
    expect(html).toContain('<link rel="modulepreload" crossorigin href="/assets/react-E.js">')
    expect(html).toContain('<link rel="stylesheet" crossorigin href="/assets/styles-F.css">')
  })

  it('public.html marca <html data-public> y no precarga Plus Jakarta Sans (solo Inter)', () => {
    const index = [
      '<!doctype html>',
      '<html lang="es"><head><script type="module" crossorigin src="/assets/index-A.js"></script>',
      '<link rel="preload" as="font" type="font/woff2" href="/assets/inter-latin-wght-normal-X.woff2" crossorigin="">',
      '<link rel="preload" as="font" type="font/woff2" href="/assets/plus-jakarta-sans-latin-wght-normal-Y.woff2" crossorigin="">',
      '</head><body><div id="root"></div></body></html>',
    ].join('\n')
    const html = composePublicHtml(index, { entry: 'assets/public-D.js', imports: [], css: [] })
    expect(html).toContain('<html lang="es" data-public>')
    expect(html).toContain('inter-latin-wght-normal-X.woff2')
    expect(html).not.toContain('plus-jakarta-sans')
  })

  it('el esqueleto del catálogo precarga la serif de su titular; la ficha no (su LCP es la foto)', () => {
    const fonts = (file: string) =>
      (PRERENDER_ROUTES.find((r) => r.file === file)?.fonts ?? []).map(String)
    expect(fonts('catalogo.html')).toHaveLength(1)
    expect(fonts('catalogo.html')[0]).toContain('newsreader')
    expect(fonts('ficha.html')).toEqual([])
  })
})
