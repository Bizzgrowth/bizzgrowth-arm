import { COPILOT_CATALOG_RATIO, type CopilotImageRatio } from '@inmobiliaria/contracts'
import { propertyName } from '../format'
import { type FormatPlan, formatPlan, RATIO_LIST } from './image-formats'
import { fail, generatePreviews, imageGate } from './image-gen'
import { checkImageRequest } from './image-policy'
import { resolveSource } from './image-source'
import { readImage } from './image-store'
import { loadProperty } from './property'
import { type QueryDef, str } from './types'

/*
 * EDITAR y CREAR imágenes con IA (consultas sin SÍ: el resultado es una VISTA PREVIA; nada
 * se guarda ni se reemplaza sin la propuesta `save_image` y el SÍ). Exigen el permiso PROPIO
 * «Crear y editar imágenes con IA» de la persona (no el nivel de cambios) y el interruptor de la
 * inmobiliaria; la política de contenido y el tope diario se revisan ANTES de llamar al modelo.
 */

export const editImageQuery: QueryDef = {
  kind: 'edit_image',
  level: 'query',
  description: `EDITAR o EMBELLECER una imagen con IA (luz, color, enderezar, cielo, orden, amueblado virtual, cambiar el FORMATO): una foto de un apartamento por su número, una imagen que mandaron al chat o una VISTA PREVIA anterior (lo que piden después de una vista previa, sin nombrar otra imagen, se aplica a ESA). Devuelve una vista previa; no guarda nada. "formats": SOLO relaciones exactas de esta lista: ${RATIO_LIST}. "fit": crop (recortar) o extend (completar bordes). "format_only": true si SOLO pidió cambiar el formato.`,
  params:
    '{"instruction": "lo que pidió, en sus palabras", "property": "P1", "photo": 3, "preview": 2, "source": "preview|original", "formats": ["9:16"], "fit": "crop|extend", "format_only": false}',
  async run(ctx, params) {
    const gate = await imageGate(ctx, 'images')
    if ('refuse' in gate) return gate.refuse
    const instruction = str(params.instruction, 2000) || ctx.text || ''
    if (!instruction) return fail('¿Qué le cambio a la imagen?')
    // los formatos los decide la IA ("formats", "fit", "format_only"). El respaldo numérico
    // («16:9») sale de lo que ESCRIBIÓ la persona, nunca de la paráfrasis de la IA.
    const plan = formatPlan(ctx.text?.trim() ? ctx.text : instruction, params)
    const found = await resolveSource(ctx, params)
    if (!found.ok)
      return found.ask ? { ok: true, text: found.reply, log: found.reply } : fail(found.reply)
    const src = found.source
    // Origen de la CADENA (una vista previa hereda el de su original).
    const root =
      src.kind === 'preview'
        ? {
            sourceKind: src.row.sourceKind as 'listing' | 'chat' | 'none',
            propertyId: src.row.propertyId,
            sourcePosition: src.row.sourcePosition,
            sourceUrl: src.row.sourceUrl,
            sourceRef: src.row.sourceRef,
          }
        : src.kind === 'listing'
          ? {
              sourceKind: 'listing' as const,
              propertyId: src.propertyId,
              sourcePosition: src.position,
              sourceUrl: src.url,
              sourceRef: null,
            }
          : {
              sourceKind: 'chat' as const,
              propertyId: null,
              sourcePosition: null,
              sourceUrl: null,
              sourceRef: src.ref,
            }
    const property = root.propertyId ? await loadProperty(ctx, null, root.propertyId) : null
    const known = property
      ? [property.title, property.description ?? '', ...(property.amenities ?? [])].join(' ')
      : ''
    const policy = checkImageRequest({
      text: `${ctx.text ?? ''} ${instruction}`,
      listing: root.sourceKind === 'listing',
      known,
    })
    if (!policy.ok) return fail(policy.reply, 'validation')
    const origin =
      root.sourceKind === 'listing' && property
        ? `de la foto ${root.sourcePosition} de ${propertyName(property)}`
        : root.sourceKind === 'chat'
          ? 'de la imagen que mandaste'
          : ''
    return generatePreviews(ctx, gate.config, {
      mode: 'edit',
      instruction,
      base: src.pic,
      refs: src.kind === 'chat' ? src.refs : [],
      plan,
      category: policy.category,
      context: null,
      ...root,
      parent: src.kind === 'preview' ? src.row : null,
      origin,
    })
  },
}

export const createImageQuery: QueryDef = {
  kind: 'create_image',
  level: 'query',
  description: `CREAR una imagen NUEVA con IA (p. ej. para promocionar un apartamento o para redes), con las fotos del apartamento como referencia. Siempre abre un hilo nuevo. Devuelve una vista previa; no guarda nada. "formats": SOLO relaciones exactas de esta lista: ${RATIO_LIST} (para redes sin formato, pregunta tú antes).`,
  params: '{"instruction": "lo que pidió", "property": "P1", "photos": [1, 2], "formats": ["4:5"]}',
  async run(ctx, params) {
    const gate = await imageGate(ctx, 'images')
    if ('refuse' in gate) return gate.refuse
    const instruction = str(params.instruction, 2000) || ctx.text || ''
    if (!instruction) return fail('¿Qué imagen creo?')
    const p = await loadProperty(ctx, params.property, params.property_id)
    const known = p ? [p.title, p.description ?? '', ...(p.amenities ?? [])].join(' ') : ''
    const policy = checkImageRequest({
      text: `${ctx.text ?? ''} ${instruction}`,
      listing: Boolean(p),
      known,
    })
    if (!policy.ok) return fail(policy.reply, 'validation')
    // Crear no recorta ni completa nada: solo las notas de relaciones no soportadas.
    const asked = formatPlan(ctx.text?.trim() ? ctx.text : instruction, {
      formats: params.formats,
    })
    let plan: FormatPlan = {
      ...asked,
      fit: null,
      formatOnly: false,
      notes: asked.notes.filter((n) => n.startsWith('El modelo no hace')),
    }
    if (!plan.ratios.length) {
      // «para redes» sin formato lo pregunta la IA (prompt). Sin formato: para una
      // publicación, el del catálogo (galería y portada del portal); si no, cuadrada.
      plan = { ...plan, ratios: [(p ? COPILOT_CATALOG_RATIO : '1:1') as CopilotImageRatio] }
    }
    const wanted = (Array.isArray(params.photos) ? params.photos : [])
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0)
    const numbers = p
      ? (wanted.length ? wanted : [1, 2, 3]).filter((n) => n <= p.images.length)
      : []
    const refs = []
    for (const n of numbers.slice(0, 14)) {
      const url = p?.images[n - 1]
      const pic = url ? await readImage(ctx.deps, ctx.scope.auth.tenant.id, url) : null
      if (pic) refs.push(pic)
    }
    const context = p
      ? [p.title, p.propertyType, p.zone, p.city, p.bedrooms ? `${p.bedrooms} habitaciones` : '']
          .filter(Boolean)
          .join(' · ')
          .slice(0, 900)
      : null
    return generatePreviews(ctx, gate.config, {
      mode: 'create',
      instruction,
      base: null,
      refs,
      plan,
      category: policy.category,
      context,
      sourceKind: 'none',
      propertyId: p?.id ?? null,
      sourcePosition: null,
      sourceUrl: null,
      sourceRef: null,
      parent: null,
      origin: p ? `para ${propertyName(p)}` : '',
    })
  },
}
