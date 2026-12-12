import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Garantía de que el menú propio (el «⋯», el clic derecho y la pulsación larga / tecla de
 * menú) cubre TODO el panel. Falla si un archivo del panel pinta acciones de fila o tarjeta (icono
 * de editar, borrar o «⋯», o un menú desplegable propio) sin usar el menú común
 * (`ActionContextMenu` / `ActionDropdownMenu` / `RowActionsMenu`).
 *
 * Si falla con un archivo nuevo: usa el menú común (ver `components/shared/row-actions-menu.tsx`).
 * Solo si NO es una fila o tarjeta con acciones (un formulario, un diálogo, un editor de campos, el
 * encabezado de un detalle) se agrega a `EXCEPCIONES` con su motivo.
 */

const FEATURES = path.resolve(import.meta.dirname, '../../src/features')
/** Portal público y sus islas: conservan el menú del navegador (decisión supuesta). */
const PUBLICAS = new Set(['public', 'public-catalog', 'portal', 'saved'])

const ACCION = /<(Trash2|Pencil|MoreHorizontal|Ellipsis|MoreVertical)\b|DropdownMenuTrigger/
const MENU_COMUN = /action-menu|row-actions-menu/

const EXCEPCIONES: Record<string, string> = {
  'shell/account-menu.tsx': 'menú de la cuenta (un solo disparador en la barra, no una fila)',
  'appointments/components/appointment-filters.tsx': 'selector de filtros',
  'appointments/components/appointment-actions.tsx': 'acciones del encabezado del detalle',
  'agenda/components/property-visit-schedule-card.tsx': 'tarjeta de ajustes con un selector',
  'platform/ai/image-model-section.tsx': 'botón de quitar del modelo de imágenes',
  'platform/ai/provider-spend.tsx': 'botón «Editar» del tope de gasto de un proveedor',
  'platform/ai/model-usage.tsx': 'botón «Editar precio» del panel de un modelo',
  'owners/components/owner-form.tsx': 'formulario',
  'owners/components/owner-detail-sheet.tsx': 'ficha de detalle del propietario',
  'assistant-config/fields/list-fields.tsx': 'editor de listas dentro de un formulario',
  'channels/whatsapp/confirm-dialogs.tsx': 'diálogos de confirmación',
  'escalations/escalation-detail-page/detail-header.tsx': 'encabezado del detalle',
  'properties/components/property-menu-button.tsx': 'menú del detalle (usa el mismo contenido)',
  'properties/components/media-manager/media-tiles.tsx':
    'mosaicos arrastrables del formulario: la pulsación larga es el arrastre',
  'properties/components/property-detail-page/index.tsx': 'encabezado del detalle',
  'inbox/composer/voice-recorder.tsx': 'grabadora de voz',
  'inbox/composer/rich-composer.tsx': 'caja de redacción',
  'inbox/composer/mic-picker.tsx': 'selector de micrófono',
  'inbox/messages/message-dialogs.tsx': 'diálogos de mensajes',
  'inbox/messages/message-menu.tsx': 'menú propio de cada mensaje (Bandeja)',
  'inbox/messages/menu-model.tsx': 'entradas del menú de mensajes (Bandeja)',
  'leads/components/lead-status-menu.tsx': 'selector de estado del detalle',
  'leads/components/lead-detail-page.tsx': 'encabezado del detalle',
  'leads/components/lead-notes-card.tsx': 'tarjeta de etiquetas y nota general (un lápiz)',
  'leads/components/lead-data-rights-card.tsx': 'tarjeta de derechos de datos',
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) return tsxFiles(full)
    return e.name.endsWith('.tsx') ? [full] : []
  })
}

const panelFiles = readdirSync(FEATURES, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !PUBLICAS.has(d.name))
  .flatMap((d) => tsxFiles(path.join(FEATURES, d.name)))
  .map((f) => ({
    rel: path.relative(FEATURES, f).split(path.sep).join('/'),
    src: readFileSync(f, 'utf8'),
  }))

describe('menú propio en todo el panel', () => {
  it('todo archivo con acciones de fila o tarjeta usa el menú común', () => {
    const sinMenu = panelFiles
      .filter((f) => ACCION.test(f.src) && !MENU_COMUN.test(f.src) && !(f.rel in EXCEPCIONES))
      .map((f) => f.rel)
    expect(sinMenu).toEqual([])
  })

  it('las excepciones siguen existiendo y siguen necesitándola', () => {
    const byRel = new Map(panelFiles.map((f) => [f.rel, f.src]))
    const obsoletas = Object.keys(EXCEPCIONES).filter((rel) => {
      const src = byRel.get(rel)
      return src === undefined || MENU_COMUN.test(src) || !ACCION.test(src)
    })
    // Una excepción que ya usa el menú común o ya no pinta acciones se quita de la lista.
    expect(obsoletas).toEqual([])
  })

  it('ningún menú «⋯» desplegable se arma a mano: va con ActionDropdownMenu', () => {
    const aMano = panelFiles
      .filter((f) => /DropdownMenuTrigger/.test(f.src) && !(f.rel in EXCEPCIONES))
      .map((f) => f.rel)
    expect(aMano).toEqual([])
  })
})
