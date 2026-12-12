import { describe, expect, it } from 'vitest'
import { ipBucket } from '../../../src/lib/ip-bucket'
import { collageOf, coverOf, fillShell } from '../../../src/modules/public/shell'

const tenant = {
  name: 'Andina <Propiedades>',
  slug: 'andina',
  logoUrl: null,
  contactPhone: null,
  publicSettings: {
    catalog_enabled: true,
    show_prices: true,
    headline: null,
    description: 'Casas & apartamentos',
    city: null,
  },
} as unknown as Parameters<typeof fillShell>[1]['tenant']

const SHELL = `<html><head><title>x</title></head><body><div id="root" data-shell="property">
<a href="/p/inmo-ssr-slug#propiedades">Propiedades</a>
<div data-slot="skeleton" aria-hidden="true" class="h-5" data-ssr-slot="tenant-name"></div>
<span data-ssr-optional="city" class="x"><span data-ssr-text="city"></span></span>
<h1><span data-ssr-text="headline">Por defecto</span></h1>
<p><span data-ssr-text="description">Por defecto</span></p>
<div class="aspect-[4/3]"><span data-ssr-slot="cover" hidden=""></span></div>
</div></body></html>`

describe('esqueleto de /p/*', () => {
  it('completa slug, textos escapados, foto LCP y datos no ejecutables', () => {
    const property = {
      title: 'Casa "linda"',
      images: ['/media/a.webp'],
      media: [
        {
          url: '/media/a.webp',
          variants: [
            { url: '/media/a-640.webp', width: 640, height: 480 },
            { url: '/media/a-320.webp', width: 320, height: 240 },
          ],
        },
      ],
    } as unknown as Parameters<typeof coverOf>[0]
    const html = fillShell(SHELL, {
      slug: 'andina',
      tenant,
      data: { tenant: { ...tenant, name: '</script><script>alert(1)</script>' } },
      cover: coverOf(property),
    })
    expect(html).toContain('href="/p/andina#propiedades"')
    expect(html).not.toContain('inmo-ssr-slug')
    expect(html).toContain(
      '<span class="truncate font-display font-semibold">Andina &lt;Propiedades&gt;</span>',
    )
    // Sin titular propio se queda el de la web; la descripción sí se reemplaza (escapada).
    expect(html).toContain('<span data-ssr-text="headline">Por defecto</span>')
    expect(html).toContain('<span data-ssr-text="description">Casas &amp; apartamentos</span>')
    // Sin ciudad, la insignia se oculta.
    expect(html).toContain('data-ssr-optional="city" hidden')
    expect(html).toContain(
      '<img src="/media/a.webp" srcset="/media/a-320.webp 320w, /media/a-640.webp 640w"',
    )
    expect(html).toContain('alt="Casa &quot;linda&quot;" fetchpriority="high"')
    expect(html).toContain(
      '<link rel="preload" as="image" fetchpriority="high" href="/media/a.webp"',
    )
    expect(html).toContain('<script type="application/json" id="inmo-public-data">')
    // El JSON no puede cerrar el <script>.
    expect(html).not.toContain('</script><script>alert(1)')
  })

  it('sin fotos no hay preload ni imagen', () => {
    const html = fillShell(SHELL, { slug: 'andina', tenant, data: {}, cover: null })
    expect(html).not.toContain('rel="preload" as="image"')
    expect(html).not.toContain('data-ssr-slot="cover"')
  })

  it('Catálogo con la foto del collage solo desde lg (picture + preload con media)', () => {
    const shell = SHELL.replace(
      '<span data-ssr-slot="cover" hidden=""></span>',
      '<span data-ssr-slot="collage" hidden=""></span>',
    )
    const item = {
      images: ['/media/b.webp'],
      coverThumbUrl: '/media/b-thumb.webp',
      coverVariants: [
        { url: '/media/b-640.webp', width: 640, height: 800 },
        { url: '/media/b-320.webp', width: 320, height: 400 },
      ],
    } as unknown as NonNullable<Parameters<typeof collageOf>[0]>
    const html = fillShell(shell, { slug: 'andina', tenant, data: {}, collage: collageOf(item) })
    expect(html).toContain(
      '<picture><source media="(min-width: 64rem)" srcset="/media/b-320.webp 320w, /media/b-640.webp 640w" sizes="(min-width: 1024px) 336px, 1px">',
    )
    // Por debajo de lg el <img> es un GIF en línea: en móvil no se descarga ninguna foto.
    expect(html).toMatch(/<img src="data:image\/gif;base64,[^"]+" alt="" fetchpriority="high"/)
    expect(html).toContain(
      '<link rel="preload" as="image" fetchpriority="high" media="(min-width: 64rem)" href="/media/b.webp"',
    )
    expect(html).not.toContain('data-ssr-slot="collage"')
    // Sin versiones procesadas: la miniatura, como la tarjeta de la web; sin URL segura, nada.
    expect(collageOf({ ...item, coverVariants: [] })?.src).toBe('/media/b-thumb.webp')
    expect(
      collageOf({ ...item, coverVariants: [], coverThumbUrl: null, images: ['javascript:x'] }),
    ).toBeNull()
    expect(collageOf(undefined)).toBeNull()
  })
})

describe('ipBucket (SEC-12)', () => {
  it('IPv4 tal cual; IPv6 por su /64 (rotar dentro del /64 no da más cupo)', () => {
    expect(ipBucket('203.0.113.7')).toBe('203.0.113.7')
    expect(ipBucket('::ffff:203.0.113.7')).toBe('203.0.113.7')
    const a = ipBucket('2001:db8:abcd:12::1')
    expect(a).toBe('2001:0db8:abcd:0012::/64')
    expect(ipBucket('2001:db8:abcd:12:ffff:1:2:3')).toBe(a)
    expect(ipBucket('2001:db8:abcd:13::1')).not.toBe(a)
    expect(ipBucket(null)).toBe('unknown')
    expect(ipBucket('unknown')).toBe('unknown')
  })
})
