import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'

/*
 * DETECTOR DE DESFASES EN FORMULARIOS. Recorre el DOM pintado y, en cada fila visual de
 * hermanos (hijos de un contenedor flex en fila o de una rejilla que comparten la misma franja
 * vertical), compara:
 *   - `etiqueta`: posición superior de las etiquetas de campos hermanos (> 2 px = desfase);
 *   - `control`: posición superior de los controles hermanos (input, select, botón…);
 *   - `altura`: alto de los controles de una línea hermanos;
 *   - `corto`: campos cortos (minutos, cantidades, códigos) estirados a más del 50 % del ancho
 *     de su formulario (y de 240 px);
 *   - `tarjeta`: tarjetas hermanas de una misma fila con alturas distintas;
 *   - `encabezado`: acción a la derecha de un título de sección/tarjeta (h2–h4) que no queda ni
 *     arriba ni centrada con el título (la empuja el subtítulo);
 *   - `desborde`: scroll horizontal en la página o en el contenido del panel (`#app-scroll`).
 * La regla que vigila: «campos en la misma fila se alinean por arriba; la ayuda va debajo del
 * control y no desplaza a los hermanos» (docs/arquitectura/FRONTEND.md › Formularios).
 */

export type FindingKind =
  | 'etiqueta'
  | 'control'
  | 'altura'
  | 'corto'
  | 'tarjeta'
  | 'encabezado'
  | 'desborde'

export interface Finding {
  kind: FindingKind
  /** Diferencia medida en px (o porcentaje del ancho en `corto`). */
  diff: number
  /** Ruta CSS corta del contenedor (data-slot, etiqueta y clases clave). */
  where: string
  /** Texto que identifica la fila (etiquetas, nombres de botones, título cercano). */
  texts: string[]
  /** Tamaño del contenedor (px). */
  box: { width: number; height: number }
  /** Marca `data-align-finding` puesta en el contenedor (para la captura). */
  mark: number
}

/** Tolerancia en px (pedido del usuario: nada por encima de 2 px). */
export const TOLERANCE = 2

/**
 * Corre en el navegador: SIN referencias a variables de fuera (Playwright serializa la función).
 * `scope` = selector donde buscar (un diálogo abierto) o el documento entero.
 */
function detect({ scope, tolerance }: { scope: string | null; tolerance: number }): Finding[] {
  const root: Element = (scope && document.querySelector(scope)) || document.body
  for (const el of Array.from(document.querySelectorAll('[data-align-finding]')))
    el.removeAttribute('data-align-finding')
  const CONTROL =
    'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]),select,textarea,button,[role=combobox],a[data-slot=button],a.inline-flex.select-none.justify-center'
  const TOGGLE = '[role=switch],[role=checkbox],input[type=checkbox]'
  const HEAVY = 'h1,h2,h3,h4,h5,h6,[data-slot=card],[data-slot=card-title],table,ul,ol,nav,section'
  const SKIP_ROLE = new Set(['switch', 'checkbox', 'radio', 'tab', 'menuitem', 'option', 'slider'])
  const findings: Finding[] = []
  const seen = new Set<string>()

  // Cachés: el detector recorre miles de nodos y cada `getComputedStyle` cuesta.
  const styles = new Map<Element, CSSStyleDeclaration>()
  const css = (el: Element) => {
    let cs = styles.get(el)
    if (!cs) {
      cs = getComputedStyle(el)
      styles.set(el, cs)
    }
    return cs
  }
  const visibility = new Map<Element, boolean>()
  const visible = (el: Element) => {
    const cached = visibility.get(el)
    if (cached !== undefined) return cached
    const r = el.getBoundingClientRect()
    const cs = css(el)
    const ok =
      r.width >= 2 &&
      r.height >= 2 &&
      cs.visibility !== 'hidden' &&
      cs.display !== 'none' &&
      !(cs.position === 'absolute' && cs.clip === 'rect(0px, 0px, 0px, 0px)') &&
      // Con un diálogo abierto, el fondo queda inerte (`aria-hidden`): no se mide.
      !el.closest('[aria-hidden="true"],[inert]')
    visibility.set(el, ok)
    return ok
  }
  const isControl = (el: Element) => {
    if (!el.matches(CONTROL)) return false
    const role = el.getAttribute('role')
    if (role && SKIP_ROLE.has(role)) return false
    if (el.getAttribute('data-slot') === 'switch' || el.getAttribute('data-slot') === 'checkbox')
      return false
    // Botones superpuestos a un input (mostrar contraseña, limpiar): van en una capa absoluta.
    const abs = (x: Element | null) => !!x && css(x).position === 'absolute'
    if (abs(el) || abs(el.parentElement)) return false
    return visible(el)
  }
  const isLabel = (el: Element) => {
    if (!el.matches('label,[data-slot=label]')) return false
    // Etiquetas de casillas/interruptores (el texto va al lado del control, no encima).
    if (el.querySelector('input[type=checkbox],input[type=radio],[role=switch],[role=checkbox]'))
      return false
    const forId = el.getAttribute('for')
    if (forId) {
      const target = document.getElementById(forId)
      // Etiqueta AL LADO de un interruptor: no es la de un campo. Encima de él, sí.
      if (
        target?.matches('[role=switch],[role=checkbox],[role=radio],input[type=checkbox]') &&
        el.getBoundingClientRect().bottom > target.getBoundingClientRect().top + 1
      )
        return false
    }
    return visible(el)
  }
  /** Hijos visibles; `display: contents` se aplana. */
  const kidsOf = (el: Element): Element[] => {
    const out: Element[] = []
    for (const k of Array.from(el.children)) {
      if (css(k).display === 'contents') out.push(...kidsOf(k))
      else if (visible(k)) out.push(k)
    }
    return out
  }
  const pathOf = (el: Element) => {
    const parts: string[] = []
    let cur: Element | null = el
    for (let i = 0; cur && i < 4; i++, cur = cur.parentElement) {
      const slot = cur.getAttribute('data-slot')
      const tag = cur.tagName.toLowerCase()
      const cls = Array.from(cur.classList)
        .filter((c) => /^(grid|flex|items-|gap-|md:|sm:|lg:|xl:|@)/.test(c))
        .slice(0, 5)
        .join('.')
      parts.unshift(slot ? `${tag}[${slot}]` : cls ? `${tag}.${cls}` : tag)
    }
    return parts.join(' > ')
  }
  const textOf = (el: Element | null | undefined) =>
    (el?.getAttribute('aria-label') || el?.textContent || el?.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50)
  const nearestHeading = (el: Element) => {
    let cur: Element | null = el
    while (cur && cur !== document.body) {
      const h = cur.querySelector('h1,h2,h3,h4,[data-slot=card-title],[role=heading]')
      if (h && visible(h)) return textOf(h)
      cur = cur.parentElement
    }
    return ''
  }
  const push = (f: Omit<Finding, 'box' | 'where' | 'mark'>, container: Element) => {
    const r = container.getBoundingClientRect()
    const where = pathOf(container)
    const key = `${f.kind}|${where}|${f.texts.join('|')}`
    if (seen.has(key)) return
    seen.add(key)
    const mark = findings.length + 1
    container.setAttribute('data-align-finding', String(mark))
    findings.push({
      ...f,
      diff: Math.round(f.diff * 10) / 10,
      where,
      box: { width: Math.round(r.width), height: Math.round(r.height) },
      mark,
    })
  }

  interface Cell {
    el: Element
    rect: DOMRect
    label: Element | null
    control: Element | null
  }
  const boxed = (el: Element) => Number.parseFloat(css(el).borderTopWidth) >= 1
  /**
   * Caja VISIBLE de un control: un input sin borde dentro de un marco (prefijo «$», sufijo «m²»)
   * o un botón dentro de un selector segmentado se ven con la caja del marco.
   */
  const boxOf = (ctrl: Element): DOMRect => {
    const r = ctrl.getBoundingClientRect()
    let cur = ctrl.parentElement
    for (let i = 0; cur && i < 3; i++, cur = cur.parentElement) {
      const p = cur.getBoundingClientRect()
      if (p.height > r.height + 12) break
      if (boxed(cur) && p.top <= r.top && p.bottom >= r.bottom) return p
    }
    return r
  }
  const cells = new Map<Element, Cell | null>()
  /**
   * Una celda es un CAMPO (una etiqueta + sus controles, sin títulos ni tarjetas dentro) o un
   * CONTROL suelto (el control o un envoltorio de su mismo tamaño). Lo demás (secciones,
   * tarjetas, columnas enteras) no se compara: sus filas internas se miden por separado.
   */
  const cellOf = (k: Element): Cell | null => {
    if (cells.has(k)) return cells.get(k) ?? null
    const rect = k.getBoundingClientRect()
    let cell: Cell | null = null
    if (isControl(k)) cell = { el: k, rect, label: null, control: k }
    else if (!isLabel(k) && !k.querySelector(HEAVY)) {
      const labels = Array.from(k.querySelectorAll('label,[data-slot=label]')).filter(isLabel)
      let controls = Array.from(k.querySelectorAll(CONTROL)).filter(isControl)
      if (controls.length === 0) {
        // Interruptor o casilla: se mide su fila (el primer envoltorio de 28 px o más), p. ej.
        // la caja «Destacada · Aparece primero en el catálogo» junto a un campo.
        const toggles = Array.from(k.querySelectorAll(TOGGLE)).filter(visible)
        let row: Element | null = toggles.length === 1 ? (toggles[0] ?? null) : null
        while (row && row !== k && row.getBoundingClientRect().height < 28) row = row.parentElement
        if (row) controls = [row]
      }
      // Un campo puede traer controles extra (colores, sugerencias): se compara el primero.
      const ok = labels.length <= 1 && controls.length > 0 && controls.length <= 12
      const first = controls[0]
      if (ok && first && labels.length === 1) {
        cell = { el: k, rect, label: labels[0] ?? null, control: first }
      } else if (ok && first && labels.length === 0) {
        // Control suelto o grupo de botones en una línea (envoltorio de su mismo alto). Un grupo
        // con marco propio (selector segmentado) se mide por su marco.
        const rs = controls.map((c) => c.getBoundingClientRect())
        const tall = Math.max(...rs.map((r) => r.height))
        const wide = rs.reduce((w, r) => w + r.width, 0)
        if (rect.height <= tall + 16 && (controls.length > 1 || rect.width <= wide + 48))
          cell = {
            el: k,
            rect,
            label: null,
            control: controls.length > 1 && boxed(k) ? k : first,
          }
      }
    }
    cells.set(k, cell)
    return cell
  }
  /** Agrupa celdas en filas visuales (franjas verticales que se solapan). */
  const rowsOf = (cells: Cell[]): Cell[][] => {
    const sorted = [...cells].sort((a, b) => a.rect.top - b.rect.top)
    const rows: Cell[][] = []
    let bottom = -Infinity
    for (const c of sorted) {
      const row = rows.at(-1)
      if (row && c.rect.top < bottom - 4) {
        row.push(c)
        bottom = Math.max(bottom, c.rect.bottom)
      } else {
        rows.push([c])
        bottom = c.rect.bottom
      }
    }
    return rows.filter((r) => r.length > 1)
  }
  /**
   * Tarjeta: `data-slot=card` o una caja con borde, esquinas redondeadas y fondo propio (KPI,
   * mosaicos). Solo las de hasta 260 px de alto: las columnas largas (formulario + resumen) pueden
   * tener alturas distintas a propósito.
   */
  const cardLike = (el: Element) => {
    const cs = css(el)
    const boxed =
      el.getAttribute('data-slot') === 'card' ||
      (Number.parseFloat(cs.borderTopWidth) >= 1 &&
        Number.parseFloat(cs.borderTopLeftRadius) >= 10 &&
        cs.backgroundColor !== 'rgba(0, 0, 0, 0)')
    const h = el.getBoundingClientRect().height
    return boxed && h >= 60 && h <= 260
  }
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values)
  const singleLine = (el: Element) =>
    el.tagName !== 'TEXTAREA' &&
    !el.matches('[contenteditable=true]') &&
    el.getBoundingClientRect().height <= 56

  const containers = [root, ...Array.from(root.querySelectorAll('*'))].filter((el) => {
    const cs = css(el)
    const flexRow = cs.display.includes('flex') && cs.flexDirection.startsWith('row')
    return (flexRow || cs.display.includes('grid')) && visible(el)
  })

  for (const container of containers) {
    const kids = kidsOf(container)
    if (kids.length < 2) continue

    // Tarjetas hermanas en una misma fila: misma altura.
    const cards = kids.filter(cardLike)
    if (cards.length > 1) {
      for (const row of rowsOf(
        cards.map((el) => ({ el, rect: el.getBoundingClientRect(), label: null, control: null })),
      )) {
        const d = spread(row.map((c) => c.rect.height))
        if (d > tolerance)
          push(
            {
              kind: 'tarjeta',
              diff: d,
              texts: row.map((c) => textOf(c.el.querySelector('h2,h3,h4,p,dt,span'))),
            },
            container,
          )
      }
    }

    const rowCells = kids.map(cellOf).filter((c): c is Cell => c !== null)
    for (const row of rowsOf(rowCells)) {
      const labeled = row.filter((c) => c.label)
      // Solo filas de formulario: con al menos un campo con etiqueta, o solo controles
      // (barras de filtros, grupos de botones).
      const texts = row.map((c) => textOf(c.label) || textOf(c.control))
      if (labeled.length > 1) {
        const d = spread(labeled.map((c) => (c.label as Element).getBoundingClientRect().top))
        if (d > tolerance) push({ kind: 'etiqueta', diff: d, texts }, container)
      }
      // Controles de 28 px o más (las muestras de color, chips e iconos sueltos no se comparan).
      const boxes = row
        .map((c) => (c.control ? { el: c.control, r: boxOf(c.control) } : null))
        .filter((b): b is { el: Element; r: DOMRect } => b !== null && b.r.height >= 28)
      if (boxes.length > 1) {
        // Desfase: ni las partes de arriba ni los centros coinciden.
        const top = spread(boxes.map((b) => b.r.top))
        const mid = spread(boxes.map((b) => b.r.top + b.r.height / 2))
        if (top > tolerance && mid > tolerance)
          push({ kind: 'control', diff: Math.min(top, mid), texts }, container)
        // Alturas distintas entre controles de una línea (centrados o no).
        const lines = boxes.filter((b) => singleLine(b.el) && b.r.height <= 56)
        const h = lines.length > 1 ? spread(lines.map((b) => b.r.height)) : 0
        if (h > tolerance) push({ kind: 'altura', diff: h, texts }, container)
      }
    }

    // Encabezado de sección o tarjeta con acción a la derecha.
    const cs = css(container)
    if (cs.display.includes('flex') && cs.flexDirection.startsWith('row') && kids.length >= 2) {
      const headBox = kids.find((k) =>
        k.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > [data-slot=card-title]'),
      )
      const heading = headBox?.querySelector(
        ':scope > h2, :scope > h3, :scope > h4, :scope > [data-slot=card-title]',
      )
      const hasSub = headBox?.querySelector(':scope > p, :scope > [data-slot=card-description]')
      const action = kids.find((k) => k !== headBox && (isControl(k) || cellOf(k)?.control))
      if (heading && hasSub && action) {
        const ctrl = isControl(action) ? action : (cellOf(action)?.control as Element)
        const h = heading.getBoundingClientRect()
        const a = ctrl.getBoundingClientRect()
        const sameRow = a.top < h.bottom + 40 && a.bottom > h.top
        const topDiff = Math.abs(a.top - h.top)
        const centerDiff = Math.abs(a.top + a.height / 2 - (h.top + h.height / 2))
        if (sameRow && topDiff > tolerance && centerDiff > tolerance)
          push(
            {
              kind: 'encabezado',
              diff: Math.min(topDiff, centerDiff),
              texts: [textOf(heading), textOf(ctrl)],
            },
            container,
          )
      }
    }
  }

  // Scroll horizontal (la página, el contenido del panel o el diálogo medido).
  const scrollers = [document.documentElement, document.getElementById('app-scroll'), scope && root]
  for (const el of scrollers) {
    if (!(el instanceof Element)) continue
    const over = el.scrollWidth - el.clientWidth
    if (over > tolerance)
      push({ kind: 'desborde', diff: over, texts: [el.id || el.tagName.toLowerCase()] }, el)
  }

  // Campos cortos estirados.
  for (const input of Array.from(root.querySelectorAll('input')).filter(visible)) {
    const max = Number(input.getAttribute('max') ?? Number.NaN)
    const maxLength = input.maxLength
    const numeric = input.type === 'number' || /^(numeric|decimal)$/.test(input.inputMode || '')
    const short =
      input.hasAttribute('data-short') ||
      (numeric && ((max > 0 && max <= 9999) || (maxLength > 0 && maxLength <= 6))) ||
      (maxLength > 0 && maxLength <= 6)
    if (!short) continue
    const box = input.closest('form,[role=dialog],[data-slot=card],section') ?? root
    const w = input.getBoundingClientRect().width
    const total = box.getBoundingClientRect().width
    if (w > 240 && w > total * 0.5)
      push(
        {
          kind: 'corto',
          diff: Math.round((w / total) * 100),
          texts: [
            textOf(
              input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null,
            ) || textOf(input),
            nearestHeading(input),
          ],
        },
        input,
      )
  }
  return findings
}

/** Mide la vista actual (o el diálogo `scope`). */
export async function detectMisalignment(page: Page, scope: string | null = null) {
  return page.evaluate(detect, { scope, tolerance: TOLERANCE })
}

/**
 * Captura de cada hallazgo: el contenedor resaltado con un borde (la captura de un elemento
 * desplaza su contenedor con scroll hasta mostrarlo). Carpeta: `LAYOUT_SHOTS` o
 * `apps/e2e/test-results/alineacion`. `LAYOUT_REPORT=<archivo>` guarda los hallazgos en JSON
 * por líneas.
 */
export async function shootFindings(page: Page, label: string, findings: Finding[]) {
  const dir = process.env.LAYOUT_SHOTS || path.join('test-results', 'alineacion')
  mkdirSync(dir, { recursive: true })
  const slug = label.replace(/[^\w-]+/g, '_').slice(0, 80)
  const files: string[] = []
  for (const f of findings.slice(0, 10)) {
    const file = path.join(dir, `${slug}-${f.mark}-${f.kind}.png`)
    const target = page.locator(`[data-align-finding="${f.mark}"]`).first()
    await target
      .evaluate((el) => {
        ;(el as HTMLElement).style.outline = '2px solid #e11d48'
        ;(el as HTMLElement).style.outlineOffset = '2px'
      })
      .catch(() => undefined)
    await target
      .screenshot({ path: file, timeout: 5_000 })
      .then(() => files.push(file))
      .catch(() => undefined)
    await target
      .evaluate((el) => {
        ;(el as HTMLElement).style.outline = ''
        ;(el as HTMLElement).style.outlineOffset = ''
      })
      .catch(() => undefined)
  }
  const report = process.env.LAYOUT_REPORT
  if (report) appendFileSync(report, `${JSON.stringify({ label, findings, files })}\n`)
  return files
}
