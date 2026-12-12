import { describe, expect, it } from 'vitest'
import { sanitizeSvg } from '../../src/lib/svg-sanitizer'

const enc = (s: string) => new TextEncoder().encode(s)
const run = (s: string) => {
  const out = sanitizeSvg(enc(s))
  return out ? new TextDecoder().decode(out) : null
}
const NS = 'xmlns="http://www.w3.org/2000/svg"'

describe('sanitizeSvg (SEC-23: reconstrucción con lista blanca)', () => {
  it.each([
    ['script', `<svg ${NS}><script>alert(1)</script></svg>`],
    ['script en mayúsculas', `<svg ${NS}><SCRIPT>alert(1)</SCRIPT></svg>`],
    ['script con CDATA', `<svg ${NS}><script><![CDATA[alert(1)]]></script></svg>`],
    ['onload en la raíz', `<svg ${NS} onload="alert(1)"></svg>`],
    ['ONCLICK en mayúsculas', `<svg ${NS}><rect ONCLICK="alert(1)"/></svg>`],
    ['manejador con prefijo', `<svg ${NS}><g xlink:onclick="x()"/></svg>`],
    [
      'foreignObject con HTML',
      `<svg ${NS}><foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject></svg>`,
    ],
    [
      'script escondido dentro de un elemento desconocido',
      `<svg ${NS}><inkscape:grupo><script>alert(1)</script></inkscape:grupo></svg>`,
    ],
    [
      'manejador en un elemento desconocido',
      `<svg ${NS}><sodipodi:namedview onload="alert(1)"/></svg>`,
    ],
    [
      'script con prefijo de namespace',
      `<svg ${NS} xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></svg>`,
    ],
    ['iframe en mayúsculas', `<svg ${NS}><IFRAME/></svg>`],
    ['enlace javascript:', `<svg ${NS}><a href="javascript:alert(1)"><rect/></a></svg>`],
    [
      'href javascript: en use',
      `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="javascript:alert(1)"/></svg>`,
    ],
    [
      'javascript: con referencia numérica',
      `<svg ${NS}><image href="javascript&#58;alert(1)"/></svg>`,
    ],
    ['javascript: con tabulador', `<svg ${NS}><use href="java&#9;script:alert(1)"/></svg>`],
    ['javascript: en otro atributo', `<svg ${NS}><rect fill="JavaScript:alert(1)"/></svg>`],
    [
      'animación que reescribe href',
      `<svg ${NS}><set attributeName="href" to="javas&#x63;ript:alert(1)"/></svg>`,
    ],
    ['animate', `<svg ${NS}><animate attributeName="x" values="0;1"/></svg>`],
    [
      'handler de SVG Tiny',
      `<svg ${NS} xmlns:ev="http://www.w3.org/2001/xml-events"><handler ev:event="load">alert(1)</handler></svg>`,
    ],
    [
      'use con SVG externo en data:',
      `<svg ${NS}><use href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=#x"/></svg>`,
    ],
    ['use con archivo externo', `<svg ${NS}><use href="https://evil.example/s.svg#a"/></svg>`],
    ['imagen remota (rastreo)', `<svg ${NS}><image href="https://rastreo.example/p.png"/></svg>`],
    ['imagen SVG en data:', `<svg ${NS}><image href="data:image/svg+xml;base64,PHN2Zz4="/></svg>`],
    ['CSS con @import', `<svg ${NS}><style>@import url(https://evil.example/x.css);</style></svg>`],
    ['CSS con url() externo', `<svg ${NS}><rect style="fill:url(https://evil.example/a)"/></svg>`],
    ['url() externo en atributo', `<svg ${NS}><rect fill="url(https://evil.example/a)"/></svg>`],
    ['CSS con escapes', `<svg ${NS}><style>rect{background:u\\72l(//evil)}</style></svg>`],
    [
      'CSS dentro de un elemento hijo de style',
      `<svg ${NS}><style><g>@import url(//evil.example/x.css);</g></style></svg>`,
    ],
    ['CSS con @font-face', `<svg ${NS}><style>@font-face{font-family:x}</style></svg>`],
    [
      'entidades del DOCTYPE',
      `<!DOCTYPE svg [<!ENTITY x "&#60;script&#62;alert(1)&#60;/script&#62;">]><svg ${NS}>&x;</svg>`,
    ],
    [
      'entidad externa (XXE)',
      `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg ${NS}><text>&xxe;</text></svg>`,
    ],
    [
      'expansión de entidades (billion laughs)',
      `<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]><svg ${NS}><text>&b;</text></svg>`,
    ],
    ['entidad con nombre desconocida', `<svg ${NS}><text>&nbsp;</text></svg>`],
    ['referencia numérica no válida', `<svg ${NS}><text>&#0;</text></svg>`],
    ['ampersand suelto', `<svg ${NS}><text>A & B</text></svg>`],
  ])('rechaza: %s', (_label, svg) => {
    expect(run(svg)).toBeNull()
  })

  it.each([
    ['no es SVG', '<html><body></body></html>'],
    ['vacío', ''],
    ['mal formado', `<svg ${NS}><g></svg>`],
    ['sin cerrar', `<svg ${NS}><g>`],
    ['dos raíces', `<svg ${NS}></svg><svg ${NS}></svg>`],
    ['texto fuera de la raíz', `hola<svg ${NS}></svg>`],
    ['atributo sin comillas', `<svg ${NS} width=10></svg>`],
    ['atributo repetido', `<svg ${NS} width="1" width="2"></svg>`],
    ['DOCTYPE después de la raíz', `<svg ${NS}><!DOCTYPE svg></svg>`],
  ])('rechaza (no es un SVG válido): %s', (_label, svg) => {
    expect(run(svg)).toBeNull()
  })

  it('rechaza UTF-8 inválido', () => {
    expect(sanitizeSvg(Uint8Array.from([0x3c, 0x73, 0x76, 0x67, 0xff, 0x3e]))).toBeNull()
  })

  it('conserva un logo normal (Inkscape) y quita lo que no es dibujo', () => {
    const out = run(
      `﻿<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Creado con Inkscape -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="120" height="40" viewBox="0 0 120 40" inkscape:version="1.3">
  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
  <sodipodi:namedview xmlns:sodipodi="x" pagecolor="#fff"/>
  <defs>
    <style>.a{fill:url(#g)} .b > .c{stroke:#000}</style>
    <linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#0a5"/><stop offset="1" stop-color="#05a"/></linearGradient>
  </defs>
  <g class="a" transform="translate(2 2)" data-x="1">
    <path d="M0 0h10v10z" fill="url(#g)"/>
    <use xlink:href="#g"/>
    <text x="20" y="20" font-family="Inter">Andina &amp; Cía &#233;</text>
    <image width="4" height="4" href="data:image/png;base64,iVBORw0KGgo="/>
  </g>
</svg>`,
    )
    expect(out).not.toBeNull()
    expect(out).toMatch(
      /^<\?xml version="1.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www.w3.org\/2000\/svg" xmlns:xlink="http:\/\/www.w3.org\/1999\/xlink" width="120"/,
    )
    for (const gone of ['nkscape', 'metadata', 'rdf', 'sodipodi', 'DOCTYPE', 'data-x', '<!--']) {
      expect(out, gone).not.toContain(gone)
    }
    for (const kept of [
      '<style>.a{fill:url(#g)} .b &gt; .c{stroke:#000}</style>',
      '<stop offset="0" stop-color="#0a5"/>',
      '<path d="M0 0h10v10z" fill="url(#g)"/>',
      '<use xlink:href="#g"/>',
      'Andina &amp; Cía é</text>',
      'href="data:image/png;base64,iVBORw0KGgo="',
    ]) {
      expect(out, kept).toContain(kept)
    }
  })

  it('cambia un namespace por defecto ajeno por el de SVG', () => {
    const out = run('<svg xmlns="http://www.w3.org/1999/xhtml"><rect width="1"/></svg>')
    expect(out).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"><rect width="1"/></svg>',
    )
  })

  it('la salida vuelve a pasar el saneado sin cambios (idempotente)', () => {
    const first = run(
      `<svg ${NS} viewBox="0 0 1 1"><g id="a"><rect width="1" height="1"/></g></svg>`,
    )
    expect(first).not.toBeNull()
    expect(run(first ?? '')).toBe(first)
  })

  it('escapa lo que decodifica: un atributo o un texto no pueden abrir otra etiqueta', () => {
    const out = run(`<svg ${NS}><text class="&quot;&gt;&lt;script&gt;">a&lt;b</text></svg>`)
    expect(out).toContain('class="&quot;&gt;&lt;script&gt;"')
    expect(out).toContain('a&lt;b')
    expect(out).not.toContain('<script')
  })

  it('un CDATA de texto se escribe escapado', () => {
    const out = run(`<svg ${NS}><text><![CDATA[<b>Andina</b>]]></text></svg>`)
    expect(out).toContain('<text>&lt;b&gt;Andina&lt;/b&gt;</text>')
  })
})
