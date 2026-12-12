import {
  INFRA_ALERT_DEFAULTS,
  INFRA_WARN_REPEAT_MINUTES,
  INFRA_WATCHDOG_MINUTES,
  type InfraAlertsSettingsInput,
  type InfraAlertsView,
  type InfraCheck,
  type InfraLevel,
  type InfraMetrics,
  type InfraReport,
  type InfraReportResult,
  type InfraTestResult,
  type InfraThresholds,
} from '@inmobiliaria/contracts'
import { and, asc, eq, inArray, lt, notInArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { infraAlertState, platformInfraAlerts, tenants } from '../../db/schema'
import { auditPlatform, type PlatformScope } from '../platform/service/common'
import { type AlertDeps, alertChannel, platformTargets, sendToTarget } from './deliver'
import { infraMessage, infraTestMessage } from './infra-messages'

/*
 * AVISOS DEL SERVIDOR (docs/seguridad/ALERTAS-SERVIDOR.md). `scripts/vigilar.sh` mide el
 * servidor y lo reporta (`POST /internal/infra/report`); aquí se aplican los umbrales (editables
 * en el panel, nada en código), se lleva la cuenta de lo que está fallando y se avisa a los
 * destinos de la PLATAFORMA con el tema `infra` con el mismo envío de los avisos de la IA
 * (`sendToTarget`): correo, celular o grupo de WhatsApp por la línea de una inmobiliaria.
 *
 * Deduplicación (una fila por chequeo en `infra_alert_state`):
 *  - falla nueva → un aviso; si no había destinos o no salió, se reintenta en el siguiente reporte;
 *  - sigue fallando → un recordatorio cada `repeatMinutes` (los de «atención» una vez al día);
 *  - se recupera → un aviso de recuperación (solo si el de la falla había salido).
 * Todo lo del mismo reporte va en UN mensaje.
 */

type Check = Pick<InfraCheck, 'key' | 'ok' | 'summary'> & { level: InfraLevel }
interface Settings {
  enabled: boolean
  viaTenantId: string | null
  thresholds: InfraThresholds
  lastReportAt: Date | null
  lastReportHost: string | null
}

export const DEFAULT_THRESHOLDS: InfraThresholds = { ...INFRA_ALERT_DEFAULTS }

async function loadSettings(tx: Tx): Promise<Settings> {
  let [row] = await tx.select().from(platformInfraAlerts).where(eq(platformInfraAlerts.id, 1))
  if (!row) {
    ;[row] = await tx.insert(platformInfraAlerts).values({ id: 1 }).returning()
  }
  if (!row) throw new Error('no hay ajustes de los avisos del servidor')
  return {
    enabled: row.enabled,
    viaTenantId: row.viaTenantId,
    thresholds: {
      diskPercent: row.diskPercent,
      memoryPercent: row.memoryPercent,
      certDays: row.certDays,
      backupHours: row.backupHours,
      repeatMinutes: row.repeatMinutes,
    },
    lastReportAt: row.lastReportAt,
    lastReportHost: row.lastReportHost,
  }
}

export const getThresholds = (deps: Pick<AlertDeps, 'data'>) =>
  deps.data.withSystem((tx) => loadSettings(tx))

const pct = (n: number) => `${Math.round(n)}%`
const hours = (n: number) => (n >= 48 ? `${Math.round(n / 24)} días` : `${Math.round(n)} h`)

/** De las medidas del servidor a chequeos, con los umbrales que fijó el superadministrador. */
export function evaluateMetrics(m: InfraMetrics, th: InfraThresholds): Check[] {
  const out: Check[] = []
  if (m.diskPercent !== undefined) {
    out.push({
      key: 'disco',
      ok: m.diskPercent < th.diskPercent,
      level: 'critical',
      summary: `Disco al ${pct(m.diskPercent)} (aviso desde ${th.diskPercent}%): liberar espacio antes de que se llene`,
    })
  }
  if (m.memoryPercent !== undefined) {
    out.push({
      key: 'memoria',
      ok: m.memoryPercent < th.memoryPercent,
      level: 'critical',
      summary: `Memoria al ${pct(m.memoryPercent)} (aviso desde ${th.memoryPercent}%)`,
    })
  }
  if (m.certDaysLeft !== undefined) {
    const left = Math.floor(m.certDaysLeft)
    out.push({
      key: 'certificado',
      ok: left >= th.certDays,
      level: 'critical',
      summary:
        left < 0
          ? `El certificado de la web VENCIÓ hace ${-left} días`
          : `El certificado de la web vence en ${left} días (aviso a los ${th.certDays})`,
    })
  }
  if (m.backupAgeHours !== undefined) {
    const age = m.backupAgeHours
    out.push({
      key: 'respaldo',
      ok: age !== null && age <= th.backupHours,
      level: 'critical',
      summary:
        age === null
          ? 'Todavía no hay ningún respaldo bueno de la base'
          : `El último respaldo de la base es de hace ${hours(age)} (máximo ${th.backupHours} h)`,
    })
  }
  const ext = m.externalBackup
  if (ext && !ext.configured) {
    out.push({
      key: 'respaldo-externo',
      ok: false,
      level: 'warn',
      summary:
        'Respaldo externo sin configurar: las fotos, los videos y los respaldos solo existen en este servidor',
    })
  } else if (ext) {
    const age = ext.ageHours
    const late = age === null || age === undefined || age > th.backupHours
    out.push({
      key: 'respaldo-externo',
      ok: !late && !ext.error,
      level: 'critical',
      summary:
        age === null || age === undefined
          ? `El respaldo externo todavía no hizo ninguna copia buena${ext.error ? ` (${ext.error})` : ''}`
          : `El respaldo externo está atrasado: última copia buena hace ${hours(age)} (máximo ${th.backupHours} h)${ext.error ? ` (${ext.error})` : ''}`,
    })
  }
  return out
}

export interface Applied {
  opened: Check[]
  reminded: Check[]
  recovered: { key: string; summary: string }[]
}

/**
 * Pone al día `infra_alert_state` con estos chequeos (solo toca sus claves) y devuelve qué hay que
 * avisar. No envía nada. Dentro de la transacción del sistema.
 */
async function sync(tx: Tx, checks: Check[], at: Date, repeatMinutes: number): Promise<Applied> {
  const out: Applied = { opened: [], reminded: [], recovered: [] }
  if (!checks.length) return out
  const rows = await tx
    .select()
    .from(infraAlertState)
    .where(
      inArray(
        infraAlertState.key,
        checks.map((c) => c.key),
      ),
    )
  const byKey = new Map(rows.map((r) => [r.key, r]))
  for (const c of checks) {
    const row = byKey.get(c.key)
    if (c.ok) {
      if (!row) continue
      await tx.delete(infraAlertState).where(eq(infraAlertState.key, c.key))
      if (row.lastNotifiedAt) out.recovered.push({ key: c.key, summary: row.summary })
      continue
    }
    if (!row) {
      await tx
        .insert(infraAlertState)
        .values({ key: c.key, level: c.level, summary: c.summary, openedAt: at, lastSeenAt: at })
      out.opened.push(c)
      continue
    }
    await tx
      .update(infraAlertState)
      .set({ level: c.level, summary: c.summary, lastSeenAt: at })
      .where(eq(infraAlertState.key, c.key))
    // Sin aviso todavía, o pasó de «atención» a crítico (p. ej. el respaldo externo se configuró y se atrasó).
    if (!row.lastNotifiedAt || (row.level !== c.level && c.level === 'critical')) {
      out.opened.push(c)
      continue
    }
    const every = c.level === 'warn' ? INFRA_WARN_REPEAT_MINUTES : repeatMinutes
    if (at.getTime() - row.lastNotifiedAt.getTime() >= every * 60_000) out.reminded.push(c)
  }
  return out
}

/** Línea de WhatsApp que envía: la elegida en el panel o, si no hay, la primera que esté conectada. */
async function platformChannel(deps: AlertDeps, viaTenantId: string | null) {
  const ids = await deps.data.withSystem(
    (tx) => tx.select({ id: tenants.id }).from(tenants).orderBy(asc(tenants.createdAt)).limit(10),
    { readOnly: true },
  )
  const candidates = [...(viaTenantId ? [viaTenantId] : []), ...ids.map((t) => t.id)]
  for (const id of new Set(candidates)) {
    const channel = await alertChannel(deps, id).catch(() => null)
    if (channel) return channel
  }
  return null
}

/** Envía el aviso a todos los destinos de la plataforma con el tema `infra`. */
async function deliver(
  deps: AlertDeps,
  viaTenantId: string | null,
  msg: Parameters<typeof sendToTarget>[2],
): Promise<{ targets: number; sent: number }> {
  const targets = await platformTargets(deps, 'infra').catch(() => [])
  if (!targets.length) return { targets: 0, sent: 0 }
  const channel = targets.some((t) => t.kind !== 'email')
    ? await platformChannel(deps, viaTenantId).catch(() => null)
    : null
  let sent = 0
  for (const t of targets) if ((await sendToTarget(deps, t, msg, channel)) === 'sent') sent++
  return { targets: targets.length, sent }
}

const link = (deps: AlertDeps) => `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/plataforma/ia`

/** Avisa lo que `sync` decidió y, si salió, anota cuándo (para el próximo recordatorio). */
async function notify(
  deps: AlertDeps,
  s: Settings,
  host: string,
  a: Applied,
  at: Date,
): Promise<void> {
  const toNotify = [...a.opened, ...a.reminded]
  if (!toNotify.length && !a.recovered.length) return
  const res = await deliver(
    deps,
    s.viaTenantId,
    infraMessage({
      host,
      opened: a.opened,
      reminded: a.reminded,
      recovered: a.recovered.map((r) => r.summary),
      link: link(deps),
    }),
  )
  if (res.sent > 0 && toNotify.length) {
    await deps.data.withSystem(async (tx) => {
      for (const c of toNotify) {
        const [row] = await tx
          .select({ n: infraAlertState.notifyCount })
          .from(infraAlertState)
          .where(eq(infraAlertState.key, c.key))
        if (!row) continue
        await tx
          .update(infraAlertState)
          .set({ lastNotifiedAt: at, notifyCount: row.n + 1 })
          .where(eq(infraAlertState.key, c.key))
      }
    })
  }
  deps.logger.info(
    {
      opened: a.opened.length,
      reminded: a.reminded.length,
      recovered: a.recovered.length,
      targets: res.targets,
      sent: res.sent,
    },
    'avisos del servidor',
  )
}

/** Un reporte de `scripts/vigilar.sh`. */
export async function handleReport(
  deps: AlertDeps,
  report: InfraReport,
  at: Date,
): Promise<InfraReportResult> {
  const { settings, applied } = await deps.data.withSystem(async (tx) => {
    const s = await loadSettings(tx)
    await tx
      .update(platformInfraAlerts)
      .set({ lastReportAt: at, lastReportHost: report.host })
      .where(eq(platformInfraAlerts.id, 1))
    const checks: Check[] = [
      ...report.checks,
      ...evaluateMetrics(report.metrics, s.thresholds),
      // La vigilancia acaba de reportar: si estaba «caída», se recupera.
      { key: 'vigilancia', ok: true, level: 'critical', summary: 'La vigilancia reporta' },
    ]
    // Lo que ya no aparece en los reportes (una línea de WhatsApp dada de baja, un servicio retirado)
    // se cierra en silencio a las 2 h sin verse: no es una recuperación.
    const keys = checks.map((c) => c.key)
    await tx
      .delete(infraAlertState)
      .where(
        and(
          notInArray(infraAlertState.key, [...keys, 'vigilancia']),
          lt(infraAlertState.lastSeenAt, new Date(at.getTime() - 2 * 3600_000)),
        ),
      )
    return { settings: s, applied: await sync(tx, checks, at, s.thresholds.repeatMinutes) }
  })
  if (settings.enabled) await notify(deps, settings, report.host, applied, at)
  return {
    opened: applied.opened.length,
    recovered: applied.recovered.length,
    reminded: applied.reminded.length,
    enabled: settings.enabled,
  }
}

/** Perro guardián: si la vigilancia deja de reportar, la propia API lo avisa (job cada 10 min). */
export async function watchReports(deps: AlertDeps, at: Date): Promise<void> {
  const { settings, applied } = await deps.data.withSystem(async (tx) => {
    const s = await loadSettings(tx)
    if (!s.lastReportAt) return { settings: s, applied: null }
    const minutes = Math.floor((at.getTime() - s.lastReportAt.getTime()) / 60_000)
    const late = minutes > INFRA_WATCHDOG_MINUTES
    const check: Check = {
      key: 'vigilancia',
      ok: !late,
      level: 'critical',
      summary: `La vigilancia del servidor no reporta desde hace ${hours(minutes / 60)}: revisar el timer inmobiliaria-vigilar o el servidor`,
    }
    return { settings: s, applied: await sync(tx, [check], at, s.thresholds.repeatMinutes) }
  })
  if (applied && settings.enabled) {
    await notify(deps, settings, settings.lastReportHost ?? 'servidor', applied, at)
  }
}

export async function getView(deps: AlertDeps): Promise<InfraAlertsView> {
  const { s, open } = await deps.data.withSystem(async (tx) => ({
    s: await loadSettings(tx),
    open: await tx.select().from(infraAlertState).orderBy(asc(infraAlertState.openedAt)),
  }))
  const targets = await platformTargets(deps, 'infra').catch(() => [])
  return {
    enabled: s.enabled,
    viaTenantId: s.viaTenantId,
    thresholds: s.thresholds,
    defaults: DEFAULT_THRESHOLDS,
    open: open.map((r) => ({
      key: r.key,
      level: r.level as InfraLevel,
      summary: r.summary,
      openedAt: r.openedAt.toISOString(),
      lastNotifiedAt: r.lastNotifiedAt?.toISOString() ?? null,
      notifyCount: r.notifyCount,
    })),
    lastReportAt: s.lastReportAt?.toISOString() ?? null,
    lastReportHost: s.lastReportHost,
    targets: targets.length,
  }
}

export async function updateSettings(
  deps: AlertDeps,
  scope: PlatformScope,
  patch: InfraAlertsSettingsInput,
): Promise<InfraAlertsView> {
  await deps.data.withSystem(async (tx) => {
    await loadSettings(tx)
    await tx
      .update(platformInfraAlerts)
      .set({ ...patch, updatedBy: scope.actor.userId })
      .where(eq(platformInfraAlerts.id, 1))
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'infra_alerts.updated',
      entity: 'infra_alerts',
      entityId: 'platform',
      diff: patch,
    })
  })
  return getView(deps)
}

/** «Enviar prueba» a los destinos con el tema Servidor. */
export async function sendTest(deps: AlertDeps): Promise<InfraTestResult> {
  const s = await deps.data.withSystem((tx) => loadSettings(tx))
  return deliver(deps, s.viaTenantId, infraTestMessage(link(deps)))
}
