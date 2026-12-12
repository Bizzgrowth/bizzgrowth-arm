/*
 * Lo que sigue a la placa en una dirección colombiana: ciudad, departamento y complemento
 * ("Apto 301", "Edificio Mirador del Parque"). Los segmentos van separados por comas; un departamento
 * conocido al final ("Chía Cundinamarca") se separa de la ciudad.
 */

export const DEPARTMENTS = [
  'amazonas',
  'antioquia',
  'arauca',
  'atlantico',
  'bolivar',
  'boyaca',
  'caldas',
  'caqueta',
  'casanare',
  'cauca',
  'cesar',
  'choco',
  'cordoba',
  'cundinamarca',
  'guainia',
  'guaviare',
  'huila',
  'la guajira',
  'guajira',
  'magdalena',
  'meta',
  'narino',
  'norte de santander',
  'putumayo',
  'quindio',
  'risaralda',
  'san andres y providencia',
  'san andres',
  'santander',
  'sucre',
  'tolima',
  'valle del cauca',
  'valle',
  'vaupes',
  'vichada',
]
const COMPLEMENT_RE =
  /^(?:apto|apartamento|apt|ap|torre|to|interior|int|casa|cs|local|lc|oficina|ofc|of|piso|edificio|edif|ed|conjunto|conj|bloque|bl|etapa|manzana|mz|lote|lt|barrio|br|urbanizacion|urb|sector|unidad|parqueadero|bodega|consultorio|condominio|zona|km|kilometro|vereda|finca)(?![a-z])/

/** Ciudad, departamento y complemento de `rest` (original) / `restFolded` (sin tildes, misma longitud). */
export function placeParts(rest: string, restFolded: string) {
  let city: string | null = null
  let state: string | null = null
  const complements: string[] = []
  const segments: { o: string; f: string }[] = []
  const re = /[,;]|\s-\s/g
  let last = 0
  for (const m of restFolded.matchAll(re)) {
    segments.push({ o: rest.slice(last, m.index), f: restFolded.slice(last, m.index) })
    last = (m.index ?? 0) + m[0].length
  }
  segments.push({ o: rest.slice(last), f: restFolded.slice(last) })
  for (const seg of segments) {
    const o = seg.o.trim().replace(/\s+/g, ' ')
    const f = seg.f.trim().replace(/\s+/g, ' ').replace(/\.$/, '')
    if (!o) continue
    if (COMPLEMENT_RE.test(f) || /^\d/.test(f)) {
      complements.push(o)
      continue
    }
    if (DEPARTMENTS.includes(f)) {
      state ??= o
      continue
    }
    const dept = DEPARTMENTS.find((d) => f.endsWith(` ${d}`))
    if (dept && !city) {
      city = o.slice(0, o.length - dept.length).trim()
      state ??= o.slice(o.length - dept.length)
      continue
    }
    if (!city) city = o
    else if (!state) state = o
    else complements.push(o)
  }
  return { city, state, complement: complements.join(', ') || null }
}
