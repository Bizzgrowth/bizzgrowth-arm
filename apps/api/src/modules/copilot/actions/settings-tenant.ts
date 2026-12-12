import {
  isoDateSchema,
  renderStaffNotice,
  SPECIAL_DATE_KIND_LABELS,
  STAFF_NOTICE_KEYS,
  STAFF_NOTICE_LABELS,
  STAFF_NOTICE_MAX,
  type StaffNoticeKey,
  specialDateInputSchema,
  staffNoticeSample,
  unknownStaffNoticeVariables,
  workingHoursSchema,
} from '@inmobiliaria/contracts'
import { listSpecialDates, putSpecialDate } from '../../agenda/special-dates'
import { getTenant, updateTenant } from '../../settings/service'
import { waSafe } from '../format'
import {
  type AreaResult,
  assertUnchanged,
  currentLines,
  fail,
  flatChanges,
  type SettingsArea,
} from './settings-base'
import { type FieldSpec, fold, parseTime, unsafeText, zodText } from './settings-fields'
import type { ActionCtx } from './types'

/*
 * Configuración del NEGOCIO por WhatsApp (`settings:manage`, como Configuración › General y
 * Notificaciones): encender/apagar el Empleado IA, el horario de atención del equipo, las fechas
 * especiales de la agenda y los textos de los avisos internos de citas. MISMO servicio del panel
 * (`updateTenant`: valida el documento fusionado y audita antes → después; `putSpecialDate`).
 */

const settingsOf = async (ctx: ActionCtx) => (await getTenant(ctx.deps, ctx.scope)).settings

// --- Empleado IA encendido / apagado ------------------------------------------------------------

const EMPLOYEE: Record<string, FieldSpec> = {
  enabled: {
    type: 'bool',
    label: 'Empleado IA (responde a los clientes por WhatsApp)',
    on: 'Encendido',
    off: 'Apagado',
  },
}

export const employeeArea: SettingsArea = {
  key: 'employee',
  hint: 'enabled (true|false)',
  async show(ctx) {
    const s = await settingsOf(ctx)
    return ['⚙️ *Empleado IA*', ...currentLines(EMPLOYEE, { enabled: s.bot_enabled })]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const s = await settingsOf(ctx)
    const r = flatChanges(EMPLOYEE, { enabled: s.bot_enabled }, changes)
    if (!r.ok) return r.result
    const off = r.value.patch.enabled === false
    return {
      ok: true,
      payload: { area: 'employee', patch: r.value.patch, before: r.value.before },
      lines: [
        '⚙️ *Empleado IA*:',
        ...r.value.lines,
        off
          ? '⚠️ Apagado, NADIE les responde a los clientes por WhatsApp hasta que lo enciendas (el equipo los atiende desde la Bandeja).'
          : 'Vuelve a responder a los clientes desde su próximo mensaje.',
      ],
    }
  },
  async apply(ctx, payload) {
    const s = await settingsOf(ctx)
    assertUnchanged({ enabled: s.bot_enabled }, payload.before as Record<string, unknown>)
    const enabled = (payload.patch as { enabled: boolean }).enabled
    await updateTenant(ctx.deps, ctx.scope, { settings: { bot_enabled: enabled } })
    return enabled ? '✅ Empleado IA encendido.' : '✅ Empleado IA apagado.'
  },
}

// --- Horario de atención del equipo -------------------------------------------------------------

const HOURS: Record<string, FieldSpec> = {
  start: { type: 'time', label: 'Abre' },
  end: { type: 'time', label: 'Cierra' },
  days: { type: 'days', label: 'Días' },
}

export const businessHoursArea: SettingsArea = {
  key: 'business_hours',
  hint: 'start (HH:MM), end (HH:MM), days ([1..6]; 0 = domingo)',
  async show(ctx) {
    const s = await settingsOf(ctx)
    return [
      '⚙️ *Horario de atención del equipo* (también el de la agenda si un asesor no tiene el suyo)',
      ...currentLines(HOURS, s.working_hours),
    ]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const s = await settingsOf(ctx)
    const r = flatChanges(HOURS, s.working_hours, changes)
    if (!r.ok) return r.result
    const parsed = workingHoursSchema.safeParse({ ...s.working_hours, ...r.value.patch })
    if (!parsed.success) return fail(`No puedo guardar eso:\n${zodText(parsed.error)}`)
    return {
      ok: true,
      payload: { area: 'business_hours', patch: r.value.patch, before: r.value.before },
      lines: ['⚙️ *Horario de atención del equipo*:', ...r.value.lines],
    }
  },
  async apply(ctx, payload) {
    const s = await settingsOf(ctx)
    assertUnchanged(s.working_hours, payload.before as Record<string, unknown>)
    await updateTenant(ctx.deps, ctx.scope, {
      settings: { working_hours: payload.patch as Record<string, never> },
    })
    return '✅ Horario de atención guardado.'
  },
}

// --- Fechas especiales de la agenda (cerrar un día / apertura especial) -------------------------

const dateText = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })

type Special = {
  kind: string
  startTime: string | null
  endTime: string | null
  note: string | null
  isActive: boolean
}
const specialText = (d: Special | null) =>
  !d?.isActive
    ? 'Normal (sin fecha especial)'
    : `${SPECIAL_DATE_KIND_LABELS[d.kind as 'open'] ?? d.kind}${d.kind === 'open' ? ` de ${d.startTime} a ${d.endTime}` : ''}${d.note ? ` («${waSafe(d.note)}»)` : ''}`

export const specialDateArea: SettingsArea = {
  key: 'special_date',
  hint: 'date (AAAA-MM-DD), kind (closed|open), start y end (HH:MM, solo open), note, active (false = quitarla)',
  async show(ctx) {
    const { items } = await listSpecialDates(ctx.scope, {})
    const active = items.filter((d) => d.isActive).slice(0, 10)
    return [
      '⚙️ *Fechas especiales de la agenda*',
      ...(active.length
        ? active.map((d) => `• ${dateText(d.date)}: ${specialText(d)}`)
        : ['• Ninguna próxima.']),
    ]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const date = isoDateSchema.safeParse(changes.date)
    if (!date.success)
      return fail('¿Qué día? Dímelo con la fecha (por ejemplo, el 24 de diciembre).')
    const { items } = await listSpecialDates(ctx.scope, { from: date.data, to: date.data })
    const current = items[0] ?? null
    const active = changes.active !== false
    const kind = active ? fold(String(changes.kind ?? 'closed')) : (current?.kind ?? 'closed')
    const input = {
      kind: kind === 'open' || kind === 'abierto' ? 'open' : 'closed',
      startTime: parseTime(changes.start) ?? null,
      endTime: parseTime(changes.end) ?? null,
      note: typeof changes.note === 'string' ? changes.note.trim().slice(0, 200) || null : null,
      isActive: active,
    }
    if (input.note && unsafeText(input.note)) return fail(unsafeText(input.note) as string)
    const parsed = specialDateInputSchema.safeParse(input)
    if (!parsed.success) return fail(`No puedo guardar eso:\n${zodText(parsed.error)}`)
    const after = {
      ...parsed.data,
      startTime: parsed.data.startTime ?? null,
      endTime: parsed.data.endTime ?? null,
      note: parsed.data.note ?? null,
    }
    if (specialText(after) === specialText(current)) {
      return {
        ok: false,
        reply: `Ya está así: ${dateText(date.data)}: ${specialText(current)}`,
        code: 'validation',
        noChange: true,
      }
    }
    return {
      ok: true,
      payload: {
        area: 'special_date',
        date: date.data,
        input: parsed.data,
        before: specialText(current),
      },
      lines: [
        '📅 *Fecha especial de la agenda*:',
        `• ${dateText(date.data)}: ${specialText(current)} → *${specialText(after)}*`,
        input.kind === 'closed' && active
          ? 'Ese día el Empleado IA no ofrece visitas (ni el equipo ni los asesores).'
          : '',
      ].filter(Boolean),
    }
  },
  async apply(ctx, payload) {
    const date = String(payload.date)
    const { items } = await listSpecialDates(ctx.scope, { from: date, to: date })
    assertUnchanged({ v: specialText(items[0] ?? null) }, { v: payload.before })
    const saved = await putSpecialDate(ctx.scope, date, specialDateInputSchema.parse(payload.input))
    return `✅ ${dateText(date)}: ${specialText(saved)}.`
  },
}

// --- Textos de los avisos internos de citas (plantillas con variables) --------------------------

function noticeKey(raw: unknown): StaffNoticeKey | null {
  const t = fold(String(raw ?? ''))
  if ((STAFF_NOTICE_KEYS as readonly string[]).includes(t)) return t as StaffNoticeKey
  return STAFF_NOTICE_KEYS.find((k) => fold(STAFF_NOTICE_LABELS[k].title) === t) ?? null
}

export const staffTextsArea: SettingsArea = {
  key: 'staff_texts',
  hint: `notice (${STAFF_NOTICE_KEYS.join('|')}), text (con sus {variables}; null = el de siempre)`,
  async show(ctx) {
    const own = (await settingsOf(ctx)).notifications.staff_texts
    return [
      '⚙️ *Textos de los avisos internos de citas*',
      ...STAFF_NOTICE_KEYS.map(
        (k) => `• ${STAFF_NOTICE_LABELS[k].title}: ${own[k] ? 'propio' : 'el de siempre'}`,
      ),
    ]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const key = noticeKey(changes.notice)
    if (!key) {
      return fail(
        `¿Cuál aviso?\n${STAFF_NOTICE_KEYS.map((k) => `• ${STAFF_NOTICE_LABELS[k].title}`).join('\n')}`,
      )
    }
    const own = (await settingsOf(ctx)).notifications.staff_texts
    const text =
      typeof changes.text === 'string' ? changes.text.replace(/\r\n/g, '\n').trim() : null
    if (text) {
      const why = unsafeText(text)
      if (why) return fail(why)
      if (text.length > STAFF_NOTICE_MAX) return fail(`Máximo ${STAFF_NOTICE_MAX} caracteres.`)
      const bad = unknownStaffNoticeVariables(key, text)
      if (bad.length) {
        return fail(
          `Ese aviso no tiene ${bad.map((b) => `{${b}}`).join(', ')}. Puedes usar: ${Object.keys(
            staffNoticeSample(key),
          )
            .map((v) => `{${v}}`)
            .join(', ')}`,
        )
      }
    }
    if ((own[key] ?? null) === (text || null)) {
      return {
        ok: false,
        reply: 'Ese aviso ya tiene ese texto.',
        code: 'validation',
        noChange: true,
      }
    }
    const preview = renderStaffNotice(key, text, staffNoticeSample(key))
    return {
      ok: true,
      payload: { area: 'staff_texts', key, text: text || null, before: own[key] ?? null },
      lines: [
        `✉️ *Aviso «${STAFF_NOTICE_LABELS[key].title}»*: ${text ? 'texto nuevo' : 'vuelve al de siempre'}.`,
        'Vista previa (con datos de ejemplo):',
        waSafe(preview),
      ],
    }
  },
  async apply(ctx, payload) {
    const s = await settingsOf(ctx)
    const key = payload.key as StaffNoticeKey
    assertUnchanged({ v: s.notifications.staff_texts[key] ?? null }, { v: payload.before })
    const texts = { ...s.notifications.staff_texts }
    if (payload.text) texts[key] = String(payload.text)
    else delete texts[key]
    await updateTenant(ctx.deps, ctx.scope, { settings: { notifications: { staff_texts: texts } } })
    return `✅ Aviso «${STAFF_NOTICE_LABELS[key].title}» guardado${payload.text ? '' : ' (el de siempre)'}.`
  },
}
