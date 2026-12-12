import {
  fieldRulesFor,
  LEAD_LIST_EXPORT_MAX,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  type LeadListExportQuery,
  type LeadListItem,
  redactFields,
} from '@inmobiliaria/contracts'
import { audit } from '../../lib/audit'
import type { Scope } from '../../lib/scope'
import { tenantTimezone } from '../appointments/repo'
import { safeTimezone } from '../appointments/rules'
import { toCsv } from '../imports/table/csv'
import { toListItem } from './mappers'
import * as repo from './repo'
import { noShowAlertAfter, resolveAssigned } from './service/helpers'

/*
 * CSV del listado de leads: los mismos filtros y orden del listado, sin página. Lo que el
 * rol no puede ver sale con la MISMA política de campos que la API JSON (`FIELD_POLICY`: teléfono,
 * correo y @usuario enmascarados para solo lectura; aquí ese rol ni siquiera tiene el permiso de
 * descarga, pero la redacción se aplica igual: defensa en profundidad). Queda en la auditoría.
 */

const PAGE = 500

const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

const HANDLED_LABEL: Record<string, string> = {
  ai: 'Empleado IA',
  human: 'Equipo',
  mixed: 'Empleado IA y equipo',
}

export const LEAD_CSV_HEADERS = [
  'Nombre',
  'Teléfono',
  'Correo',
  'Canal',
  'Usuario del canal',
  'Estado',
  'Origen',
  'Puntaje',
  'Asesor',
  'Atiende',
  'Etiquetas',
  'Último contacto',
  'Creado',
] as const

/** `` en la zona del tenant (lo que se ve en el panel). */
function localDateTime(iso: string | null, tz: string): string {
  if (!iso) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? ''
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')}`
}

export function leadCsvRow(lead: LeadListItem, tz: string): string[] {
  return [
    lead.name ?? '',
    lead.phone ?? '',
    lead.email ?? '',
    CHANNEL_LABEL[lead.channel] ?? lead.channel,
    lead.channelHandle ?? '',
    lead.isContact ? 'Contacto' : LEAD_STATUS_LABELS[lead.status],
    LEAD_SOURCE_LABELS[lead.source],
    String(lead.score),
    lead.assignedUser?.fullName ?? '',
    lead.handledBy ? (HANDLED_LABEL[lead.handledBy.kind] ?? '') : '',
    lead.tags.join(', '),
    localDateTime(lead.lastContactAt, tz),
    localDateTime(lead.createdAt, tz),
  ]
}

export interface LeadsCsv {
  csv: string
  /** Filas exportadas. */
  count: number
  /** Cuántos leads coinciden con los filtros (más que `count` si se cortó en el tope). */
  total: number
  truncated: boolean
}

export async function exportLeadsCsv(scope: Scope, q: LeadListExportQuery): Promise<LeadsCsv> {
  const filters: repo.LeadFilters = { ...q, assignedTo: resolveAssigned(scope, q.assignedTo) }
  const rules = fieldRulesFor(scope.auth.role, 'leads')
  return scope.db.run(async (tx) => {
    const tz = safeTimezone(await tenantTimezone(tx, scope.auth.tenant.id))
    const alertAfter = await noShowAlertAfter(tx, scope.auth.tenant.id)
    const rows: string[][] = []
    let total = 0
    for (let page = 1; rows.length < LEAD_LIST_EXPORT_MAX; page++) {
      const res = await repo.list(tx, filters, {
        page,
        pageSize: PAGE,
        sort: q.sort,
        order: q.order,
      })
      total = res.total
      for (const r of res.rows) {
        if (rows.length >= LEAD_LIST_EXPORT_MAX) break
        const item = toListItem(r, alertAfter, false)
        rows.push(leadCsvRow(rules ? redactFields(item, rules) : item, tz))
      }
      if (res.rows.length < PAGE || page * PAGE >= total) break
    }
    await audit(tx, scope, {
      action: 'lead.list_exported',
      entity: 'lead',
      diff: { count: rows.length, total, filters: { ...q, assignedTo: q.assignedTo } },
    })
    return {
      csv: toCsv([[...LEAD_CSV_HEADERS], ...rows]),
      count: rows.length,
      total,
      truncated: total > rows.length,
    }
  })
}
