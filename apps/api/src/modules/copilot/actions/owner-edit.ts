import {
  COPILOT_OWNER_FIELDS,
  type CopilotOwnerField,
  DAY_LABELS,
  isCopilotOwnerField,
  maskPhone,
  ownerUpdateSchema,
  PROPERTY_STATUS_LABELS,
  type PropertyStatus,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import { getOwner, updateOwner } from '../../owners/service'
import { NO_DIRECT, SENT_DIRECT, sendDirect } from '../direct'
import { bold } from '../format'
import { dryRun } from './dry-run'
import { type OwnerHit, ownerById, searchOwners } from './owner'
import type { ActionCtx, ActionDef, Prepared, QueryDef } from './types'
import { refuse, str } from './types'

/*
 * PROPIETARIOS desde el copiloto (datos personales, Ley 1581): SOLO con el nivel «Consultar
 * y hacer cambios» (la ficha tampoco se muestra a «Solo consultar»). Editar = `updateOwner`, el
 * MISMO servicio y esquema del formulario del panel (`ownerUpdateSchema`: nombre, celular E.164,
 * correo, preferencia de contacto, notas de disponibilidad y si aprueba cada visita); celular
 * repetido y demás reglas del panel se validan en seco antes del SÍ. El panel no pide consentimiento
 * aparte para propietarios ni tiene documento de identidad: el copiloto tampoco (se responde que
 * eso no existe en la plataforma). La ficha que se muestra NO queda en la bitácora del chat (la IA
 * la leería en los turnos siguientes).
 */

const PREF: Record<string, string> = { whatsapp: 'WhatsApp', call: 'Llamada', email: 'Correo' }
const MAX_OPTIONS = 8

type Found = { ok: true; owner: OwnerHit } | { ok: false; prepared: Prepared; many?: OwnerHit[] }

/** Propietario: `owner_id` (opción elegida en el hilo) → O1… → búsqueda por nombre o celular. */
async function findOwner(ctx: ActionCtx, action: string, params: Record<string, unknown>) {
  const chosen =
    (await ownerById(ctx, params.owner_id)) ??
    (typeof params.owner === 'string' && ctx.refs.O.get(params.owner)
      ? await ownerById(ctx, ctx.refs.O.get(params.owner)?.id)
      : null)
  if (chosen) return { ok: true, owner: chosen } satisfies Found
  const name = str(params.owner_name, 120)
  const phone = str(params.owner_phone, 40)
  const hits = await searchOwners(ctx, name, phone)
  if (hits.length === 1 && hits[0]) return { ok: true, owner: hits[0] } satisfies Found
  if (!hits.length) {
    return {
      ok: false,
      prepared: refuse(
        `No encontré a ${name || phone || 'ese propietario'} entre tus propietarios.`,
        'not_found',
      ),
    } satisfies Found
  }
  const list = hits.slice(0, MAX_OPTIONS)
  const prepared: Prepared = {
    ok: false,
    code: 'validation',
    reply: [
      `Hay ${hits.length > MAX_OPTIONS ? `más de ${MAX_OPTIONS}` : list.length} propietarios que coinciden:`,
      ...list.map((o, i) => `${i + 1}) ${o.name} (${maskPhone(o.phone)})`),
      '¿Cuál? Respóndeme con el número.',
    ].join('\n'),
    choice: {
      action,
      params,
      options: list.map((o) => ({ id: o.id, label: o.name })),
      param: 'owner_id',
    },
  }
  return { ok: false, prepared, many: list } satisfies Found
}

/** `full`: el valor NUEVO se muestra completo (auditoría A3); el anterior, enmascarado. */
function show(field: CopilotOwnerField, v: unknown, full = false): string {
  if (v === null || v === undefined || v === '') return '(vacío)'
  if (field === 'phone') return full ? String(v) : maskPhone(String(v))
  if (typeof v === 'boolean') return v ? 'Sí' : 'No'
  if (Array.isArray(v)) return v.map((x) => PREF[String(x)] ?? String(x)).join(', ')
  return String(v)
}

const issuesText = (e: z.ZodError) =>
  e.issues
    .slice(0, 4)
    .map((i) => {
      const k = String(i.path[0] ?? '')
      return isCopilotOwnerField(k) ? `${COPILOT_OWNER_FIELDS[k]}: ${i.message}` : i.message
    })
    .join('\n')

const FIELDS = Object.entries(COPILOT_OWNER_FIELDS)
  .map(([k, l]) => `${k} (${l})`)
  .join(', ')

export const editOwner: ActionDef = {
  kind: 'edit_owner',
  description: `Editar los datos de un propietario (O1… o owner_name/owner_phone). changes con estas claves: ${FIELDS}. phone en E.164 (+57…); contactPreference = lista de whatsapp, call, email. No existe «documento»: eso no está en la plataforma.`,
  params:
    '{"owner": "O1", "owner_name": null, "owner_phone": null, "changes": {"phone": "+573001234567"}}',
  async prepare(ctx, params): Promise<Prepared> {
    const found = await findOwner(ctx, 'edit_owner', params)
    if (!found.ok) return found.prepared
    const raw = params.changes && typeof params.changes === 'object' ? params.changes : {}
    const kept: Record<string, unknown> = {}
    const rejected: string[] = []
    for (const [k, v] of Object.entries(raw)) {
      if (isCopilotOwnerField(k)) kept[k] = v
      else rejected.push(k)
    }
    if (!Object.keys(kept).length) {
      return refuse(
        rejected.length
          ? `Eso no se puede cambiar por aquí (${rejected.join(', ')}). Del propietario cambio: ${Object.values(COPILOT_OWNER_FIELDS).join(', ')}.`
          : '¿Qué dato del propietario cambio?',
        rejected.length ? 'not_supported' : 'validation',
      )
    }
    const input = ownerUpdateSchema.safeParse(kept)
    if (!input.success) return refuse(`No puedo guardar eso:\n${issuesText(input.error)}`)
    const before = await getOwner(ctx.scope, found.owner.id)
    // Mismo servicio en seco: celular repetido, teléfonos adicionales y demás reglas del panel.
    await dryRun(ctx.scope, (s) => updateOwner(s, before.id, input.data))
    const lines = (Object.keys(input.data) as CopilotOwnerField[]).map(
      (k) =>
        `• ${COPILOT_OWNER_FIELDS[k]}: ${show(k, before[k])} → *${show(k, input.data[k], true)}*`,
    )
    return {
      ok: true,
      op: {
        kind: 'edit_owner',
        payload: { ownerId: before.id, input: input.data, ownerName: before.name },
        summary: [
          `👤 Datos del propietario ${bold(before.name)}:`,
          ...lines,
          ...(rejected.length
            ? [`(No incluí: ${rejected.join(', ')}; eso no está en la plataforma.)`]
            : []),
        ],
      },
    }
  },
  async execute(ctx, p) {
    await updateOwner(ctx.scope, String(p.ownerId), ownerUpdateSchema.parse(p.input))
    return `✅ Datos de ${p.ownerName ?? 'el propietario'} actualizados`
  },
}

export const ownerDetails: QueryDef = {
  kind: 'owner_details',
  level: 'edit',
  description:
    'Ver la ficha de un propietario (O1… o owner_name/owner_phone): contacto, preferencias, disponibilidad y sus apartamentos.',
  params: '{"owner": "O1", "owner_name": null, "owner_phone": null}',
  async run(ctx, params) {
    const found = await findOwner(ctx, 'owner_details', params)
    if (!found.ok) {
      if (found.many) {
        const list = found.many.map((o, i) => `${i + 1}) ${o.name} (${maskPhone(o.phone)})`)
        return {
          ok: false,
          code: 'validation',
          reply: [
            'Hay varios propietarios que coinciden:',
            ...list,
            '¿Cuál? Dime su celular.',
          ].join('\n'),
        }
      }
      return found.prepared.ok
        ? { ok: false, reply: 'No lo encontré.', code: 'not_found' }
        : { ok: false, reply: found.prepared.reply, code: found.prepared.code }
    }
    const o = await getOwner(ctx.scope, found.owner.id)
    const slots = o.availability
      .filter((s) => s.isActive)
      .map((s) => `${DAY_LABELS[s.dayOfWeek]} ${s.startTime.slice(0, 5)}–${s.endTime.slice(0, 5)}`)
    const props = o.properties.map(
      (p) =>
        `  – ${p.title}${p.propertyCode ? ` (${p.propertyCode})` : ''} · ${PROPERTY_STATUS_LABELS[p.status as PropertyStatus] ?? p.status}`,
    )
    const text = [
      `👤 ${bold(o.name)}`,
      `• Celular: ${o.phone}`,
      ...(o.contactPhones.length
        ? [`• Otros teléfonos: ${o.contactPhones.map((c) => `${c.label} ${c.phone}`).join(', ')}`]
        : []),
      `• Correo: ${o.email ?? '(sin correo)'}`,
      `• Prefiere: ${show('contactPreference', o.contactPreference)}`,
      `• Aprueba cada visita: ${o.requiresVisitApproval ? 'Sí' : 'No'}`,
      `• Disponibilidad: ${slots.length ? slots.join(', ') : '(sin franjas)'}`,
      ...(o.availabilityNotes ? [`• Notas: ${o.availabilityNotes}`] : []),
      `• Apartamentos: ${props.length ? '' : '(ninguno)'}`,
      ...props,
    ].join('\n')
    const log = `(Mostré la ficha del propietario ${o.name}; sus datos de contacto no quedan en este historial.)`
    // Auditoría 2 (H-1581): en un grupo, solo lo mínimo enmascarado; la ficha, por chat directo.
    if (ctx.chat.group) {
      const sent = await sendDirect(ctx, text, log)
      return {
        ok: true,
        text: [
          `👤 ${bold(o.name)} · ${maskPhone(o.phone)}`,
          `• Apartamentos: ${o.properties.length}`,
          sent ? SENT_DIRECT : NO_DIRECT,
        ].join('\n'),
        log,
      }
    }
    return { ok: true, text, log }
  },
}
