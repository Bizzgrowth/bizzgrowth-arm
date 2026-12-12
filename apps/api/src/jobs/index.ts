import { type JobWithMetadata, PgBoss } from 'pg-boss'
import { purgeAuthData } from '../auth/maintenance'
import type { AppDeps } from '../context'
import {
  createMemoryQueue,
  JOB_NAMES,
  type JobHandler,
  type JobName,
  type JobQueue,
} from '../integrations/runtime'
import { flushDueAlerts } from '../modules/ai-alerts/incidents'
import { watchReports } from '../modules/ai-alerts/infra'
import { refreshInstagramTokens } from '../modules/channels/instagram-token'
import {
  purgeExpiredCopilotImages,
  purgeExpiredCopilotSheets,
} from '../modules/copilot/image-retention'
import { notifyPhotoResults } from '../modules/copilot/photo-results'
import { expireDueProposals } from '../modules/copilot/proposals'
import { purgeCopilotData } from '../modules/copilot/retention'
import { ensureSelfLid } from '../modules/copilot/self-lid'
import { deliverVideo, expireStaleVideos, parseVideoDone } from '../modules/copilot/video-delivery'
import { purgeExpiredCopilotVoice } from '../modules/copilot/voice-retention'
import { parseExternalSyncJob } from '../modules/external-sync/enqueue'
import { runExternalSync } from '../modules/external-sync/job'
import { runImport } from '../modules/imports/job'
import { purgeImportData } from '../modules/imports/maintenance'
import { refreshContactAvatar } from '../modules/inbox/avatar'
import { sweepOrphanAvatars } from '../modules/inbox/avatar-sweep'
import { resumeDueAbusePauses } from '../modules/messaging/abuse/sweep'
import { sendDeferredClientNotice } from '../modules/messaging/appointments/deferred-notice'
import { purgeExpiredAudio } from '../modules/messaging/audio-retention'
import {
  type InboundJob,
  processInbound,
  processReply,
  type ReplyJob,
} from '../modules/messaging/pipeline'
import { runAiTextReview } from '../modules/moderation/service'
import { cleanupMedia } from '../modules/property-media/service'
import { createMediaUploads } from '../modules/property-media/uploads'
import { indexNowJob } from '../modules/robots/indexnow'
import { sendDueDailySummaries } from '../modules/team-reports/daily'
import { alertHotLeads } from '../modules/team-reports/hot-lead'
import {
  dispatchWebhookDeliveries,
  purgeWebhookDeliveries,
  startWebhookLoop,
} from '../modules/webhooks-out/dispatcher'
import { resolveChannel } from '../modules/whatsapp/channels'
import { watchChannelDowns } from '../modules/whatsapp/channels/down-watch'
import { watchReception } from '../modules/whatsapp/reception/watch'
import {
  alertUnconfirmed,
  askVisitOutcome,
  autoDespause,
  closeStaleConversations,
  escalateUnanswered,
  expirePendingApprovals,
  maintenanceCleanup,
  retryPendingMessages,
  sendColdFollowups,
  sendReminders,
  sendVisitSurveys,
  watchUnansweredTurns,
} from './automations'
import { reportDeadLetter } from './dead-letter'
import { startHeartbeat } from './heartbeat'
import { grantMediaQueueAccess } from './media-access'
import { ensureMediaQueues } from './media-queues'
import { dispatchOutbox, startOutboxLoop } from './outbox'

/*
 * Trabajos en segundo plano con pg-boss 12 (esquema `pgboss`, rol app_admin).
 *  Colas de eventos:  whatsapp-inbound (por mensaje) · whatsapp-reply (stately, una por
 *                     tenant:teléfono).
 *  Cron (UTC):        reintentos cada minuto · recordatorios cada 10 min · auto-despausa cada
 *                     15 min · sin respuesta cada 5 min · aprobaciones y propuestas del
 *                     copiloto vencidas cada 5 min ·
 *                     abandonadas cada hora · mantenimiento 03:15 · multimedia huérfana y subidas
 *                     vencidas 03:45 · fotos de perfil huérfanas 03:55 · token de Instagram 04:20 · outbox (respaldo) cada minuto ·
 *                     avisos al equipo (resumen diario y cliente caliente) cada 5 min.
 *  Outbox: bucle propio (sondeo JOB_OUTBOX_POLL_MS + LISTEN), además del cron de respaldo.
 *  Webhooks salientes: bucle propio (WEBHOOK_POLL_MS + aviso del fan-out) y el mismo
 *  cron de respaldo del outbox; su limpieza va en el mantenimiento de las 03:15.
 * Sin JOBS_ENABLED la cola queda en memoria y procesa en el mismo proceso (sin cron).
 */

export function jobHandlers(deps: AppDeps): Record<JobName, JobHandler> {
  let uploads: ReturnType<typeof createMediaUploads> | undefined
  const mediaUploads = () => {
    uploads ??= createMediaUploads(deps)
    return uploads
  }
  return {
    [JOB_NAMES.inbound]: (d) => processInbound(deps, d as unknown as InboundJob),
    [JOB_NAMES.reply]: (d) => processReply(deps, d as unknown as ReplyJob),
    [JOB_NAMES.outbox]: async () => {
      await dispatchOutbox(deps, { limit: 50 })
      // Respaldo del bucle de webhooks salientes.
      await dispatchWebhookDeliveries(deps, { limit: 50 })
    },
    [JOB_NAMES.retryPending]: async () => {
      await retryPendingMessages(deps)
    },
    [JOB_NAMES.reminders]: async () => {
      await sendReminders(deps)
      await alertUnconfirmed(deps)
      // automatizaciones hacia clientes (cada una captura sus propios errores).
      await sendVisitSurveys(deps)
      await sendColdFollowups(deps)
    },
    [JOB_NAMES.visitOutcome]: async () => {
      await askVisitOutcome(deps)
    },
    [JOB_NAMES.autoDespause]: async () => {
      await autoDespause(deps)
    },
    [JOB_NAMES.unanswered]: async () => {
      await escalateUnanswered(deps)
    },
    // garantía de respuesta (reintenta una vez el turno perdido; si vuelve a fallar, avisa).
    [JOB_NAMES.replyWatchdog]: async () => {
      const res = await watchUnansweredTurns(deps)
      if (res.retried || res.alerted) deps.logger.info(res, 'vigilante de respuestas')
    },
    [JOB_NAMES.expireApprovals]: async () => {
      await expirePendingApprovals(deps)
      // propuestas del copiloto vencidas sin confirmar → `expired` (no solo al confirmar).
      const proposals = await expireDueProposals(deps, deps.integrations.clock.now())
      if (proposals) deps.logger.info({ proposals }, 'propuestas del copiloto vencidas')
    },
    [JOB_NAMES.staleConversations]: async () => {
      await closeStaleConversations(deps)
    },
    [JOB_NAMES.cleanup]: async () => {
      const purged = await maintenanceCleanup(deps)
      if (
        purged.dedup ||
        purged.outbox ||
        purged.monitor ||
        purged.aiUsage ||
        purged.assistantTraces
      ) {
        deps.logger.info(purged, 'limpieza de mantenimiento')
      }
      const hooks = await purgeWebhookDeliveries(deps)
      if (hooks.payloads || hooks.deleted) deps.logger.info(hooks, 'limpieza de webhooks')
      const imports = await purgeImportData(deps)
      if (imports.drafts || imports.files || imports.rejections) {
        deps.logger.info(imports, 'limpieza de importaciones')
      }
      // el historial del copiloto se conserva (auditoría); solo intentos de no
      // autorizados y códigos de vinculación, a los 30 días.
      const copilot = await purgeCopilotData(deps)
      if (copilot.attempts || copilot.codes) {
        deps.logger.info(copilot, 'limpieza del copiloto')
      }
      // el archivo de audio se borra a los AUDIO_RETENTION_DAYS (90); la transcripción queda.
      const audio = await purgeExpiredAudio(deps)
      if (audio.expired || audio.failed) deps.logger.info(audio, 'limpieza de audios vencidos')
      // las notas de voz del copiloto (copilot_messages.attachment) con la misma retención.
      const voice = await purgeExpiredCopilotVoice(deps)
      if (voice.expired || voice.failed) {
        deps.logger.info(voice, 'limpieza de notas de voz vencidas del copiloto')
      }
      // vistas previas con IA nunca guardadas: se borra el archivo a los N días (registro queda).
      const previews = await purgeExpiredCopilotImages(deps, deps.integrations.clock.now())
      if (previews.expired || previews.failed) {
        deps.logger.info(previews, 'limpieza de vistas previas vencidas del copiloto')
      }
      const sheets = await purgeExpiredCopilotSheets(deps, deps.integrations.clock.now())
      if (sheets.expired || sheets.failed) {
        deps.logger.info(sheets, 'limpieza de mosaicos y PDF vencidos del copiloto')
      }
      const auth = await purgeAuthData(deps.dbs.admin, deps.env)
      if (auth.events || auth.throttle || auth.verifications) {
        deps.logger.info(auth, 'limpieza de datos de autenticación')
      }
    },
    [JOB_NAMES.moderationText]: async (d) => {
      if (typeof d.tenantId !== 'string' || typeof d.propertyId !== 'string') return
      await runAiTextReview(deps, { tenantId: d.tenantId, propertyId: d.propertyId })
    },
    [JOB_NAMES.instagramTokenRefresh]: async () => {
      await refreshInstagramTokens(deps)
    },
    [JOB_NAMES.externalSync]: async (d) => {
      const job = parseExternalSyncJob(d)
      if (job) await runExternalSync(deps, job)
    },
    [JOB_NAMES.dataImport]: async (d) => {
      if (typeof d.tenantId !== 'string' || typeof d.importId !== 'string') return
      await runImport(deps, { tenantId: d.tenantId, importId: d.importId })
    },
    [JOB_NAMES.aiFailureAlerts]: async () => {
      await flushDueAlerts(deps, deps.integrations.clock.now())
    },
    // resultado de la moderación de las fotos que entraron por el copiloto.
    // LID propio de la línea en un grupo que recibió el tema copiloto (mención por LID).
    [JOB_NAMES.copilotSelfLid]: async (d) => {
      if (typeof d.tenantId !== 'string' || typeof d.group !== 'string') return
      const channel = await resolveChannel(deps, d.tenantId, {
        channelType: 'whatsapp',
        requireGroups: true,
      })
      await ensureSelfLid(deps, channel, {
        tenantId: d.tenantId,
        group: d.group,
        label: typeof d.label === 'string' ? d.label : null,
        force: true,
      })
    },
    [JOB_NAMES.copilotPhotoResults]: async () => {
      await notifyPhotoResults(deps, deps.integrations.clock.now())
      // videos para estados que el servicio `media` nunca avisó (caído, reintentos agotados).
      await expireStaleVideos(deps, deps.integrations.clock.now())
    },
    // el servicio `media` terminó (o no pudo) un video para estados: se envía al chat.
    [JOB_NAMES.copilotVideoDone]: async (d) => {
      const done = parseVideoDone(d)
      if (done) await deliverVideo(deps, done)
    },
    // aviso de un cambio en la cita reprogramado a la siguiente hora de la Ley 2300.
    [JOB_NAMES.clientNoticeDeferred]: async (d) => {
      const outcome = await sendDeferredClientNotice(deps, d)
      deps.logger.info({ outcome }, 'aviso diferido al cliente')
    },
    // foto de perfil de un contacto (deduplicada por contacto al encolar).
    [JOB_NAMES.contactAvatar]: async (d) => {
      if (typeof d.tenantId !== 'string' || typeof d.leadId !== 'string') return
      await refreshContactAvatar(deps, { tenantId: d.tenantId, leadId: d.leadId })
    },
    // carpetas de fotos de perfil huérfanas (leads borrados por SQL, inmobiliaria borrada).
    [JOB_NAMES.contactAvatarSweep]: async () => {
      await sweepOrphanAvatars(deps)
    },
    // líneas por QR que envían pero no reciben (reinicio una vez y aviso).
    // y canales que se cayeron (aviso una vez por caída y aviso de reconexión).
    [JOB_NAMES.receptionWatch]: async () => {
      const now = deps.integrations.clock.now()
      const res = await watchReception(deps, now)
      if (res.restarted || res.alerted || res.recovered) {
        deps.logger.info(res, 'vigilancia de recepción de WhatsApp')
      }
      const downs = await watchChannelDowns(deps, now)
      if (downs.down || downs.recovered) deps.logger.info(downs, 'vigilancia de caídas de canales')
    },
    // la vigilancia del servidor dejó de reportar.
    [JOB_NAMES.infraWatch]: async () => {
      await watchReports(deps, deps.integrations.clock.now())
    },
    // IndexNow (apagado por defecto; ver modules/robots/indexnow.ts).
    [JOB_NAMES.seoIndexNow]: indexNowJob(deps),
    // un cliente que el antiabuso calló no se queda sin respuesta al vencer el enfriamiento.
    [JOB_NAMES.abuseCooldown]: async () => {
      const resumed = await resumeDueAbusePauses(deps)
      if (resumed) deps.logger.info({ resumed }, 'pausas del antiabuso reanudadas')
    },
    // resumen diario al equipo (hora local de cada inmobiliaria) y cliente caliente.
    [JOB_NAMES.teamReports]: async () => {
      const now = deps.integrations.clock.now()
      const daily = await sendDueDailySummaries(deps, now)
      const hot = await alertHotLeads(deps, now)
      if (daily || hot) deps.logger.info({ daily, hot }, 'avisos al equipo')
    },
    [JOB_NAMES.mediaCleanup]: async () => {
      const res = await cleanupMedia(deps, mediaUploads(), deps.integrations.clock.now())
      if (res.orphans || res.expiredUploads) deps.logger.info(res, 'limpieza de multimedia')
    },
  }
}

export const SCHEDULES: { name: JobName; cron: string }[] = [
  { name: JOB_NAMES.retryPending, cron: '* * * * *' },
  // cada 5 min (la franja de la Ley 2300 pone el "último momento permitido").
  { name: JOB_NAMES.reminders, cron: '*/5 * * * *' },
  { name: JOB_NAMES.visitOutcome, cron: '*/5 * * * *' },
  { name: JOB_NAMES.autoDespause, cron: '*/15 * * * *' },
  { name: JOB_NAMES.unanswered, cron: '*/5 * * * *' },
  { name: JOB_NAMES.replyWatchdog, cron: '* * * * *' },
  // cada 5 min (antes 30) porque también vence las propuestas del copiloto (10 min).
  { name: JOB_NAMES.expireApprovals, cron: '*/5 * * * *' },
  { name: JOB_NAMES.staleConversations, cron: '7 * * * *' },
  { name: JOB_NAMES.cleanup, cron: '15 3 * * *' },
  { name: JOB_NAMES.mediaCleanup, cron: '45 3 * * *' },
  { name: JOB_NAMES.contactAvatarSweep, cron: '55 3 * * *' },
  { name: JOB_NAMES.instagramTokenRefresh, cron: '20 4 * * *' },
  { name: JOB_NAMES.outbox, cron: '* * * * *' },
  { name: JOB_NAMES.aiFailureAlerts, cron: '* * * * *' },
  { name: JOB_NAMES.copilotPhotoResults, cron: '* * * * *' },
  { name: JOB_NAMES.receptionWatch, cron: '*/2 * * * *' },
  { name: JOB_NAMES.infraWatch, cron: '*/10 * * * *' },
  { name: JOB_NAMES.seoIndexNow, cron: '*/5 * * * *' },
  { name: JOB_NAMES.abuseCooldown, cron: '* * * * *' },
  { name: JOB_NAMES.teamReports, cron: '*/5 * * * *' },
]

function bossQueue(boss: PgBoss): JobQueue {
  return {
    kind: 'pgboss',
    async send(name, data, opts = {}) {
      await boss.send(name, data, {
        ...(opts.startAfterSeconds ? { startAfter: opts.startAfterSeconds } : {}),
        ...(opts.singletonKey ? { singletonKey: opts.singletonKey } : {}),
      })
    },
  }
}

/** Arranca pg-boss, colas, cron, workers y el despachador del outbox. */
export async function startJobs(deps: AppDeps): Promise<{ stop: () => Promise<void> }> {
  const log = deps.logger.child({ module: 'jobs' })
  const handlers = jobHandlers(deps)
  if (!deps.env.JOBS_ENABLED) {
    const memory = createMemoryQueue({ autoRun: true, logger: log })
    for (const [name, h] of Object.entries(handlers)) memory.register(name as JobName, h)
    deps.integrations.queue = memory
    deps.jobsHealth = () => 'disabled'
    log.warn('JOBS_ENABLED=false: cola en memoria, sin cron ni outbox')
    return { stop: async () => {} }
  }

  const boss = new PgBoss({
    connectionString: deps.env.DATABASE_ADMIN_URL,
    schema: 'pgboss',
    createSchema: false,
    max: 5,
    application_name: 'inmobiliaria-jobs',
  })
  boss.on('error', (err: unknown) => log.error({ err }, 'pg-boss'))
  await boss.start()

  const retry = { retryLimit: 3, retryDelay: 10, retryBackoff: true, expireInSeconds: 300 }
  for (const name of Object.values(JOB_NAMES)) {
    const existing = await boss.getQueue(name)
    if (existing) continue
    await boss.createQueue(name, {
      ...retry,
      // una importación grande puede tardar más de 5 min (es reanudable por lotes).
      ...(name === JOB_NAMES.dataImport ? { expireInSeconds: 3600, retryLimit: 2 } : {}),
      // Una respuesta activa y otra en espera por tenant:teléfono (buffer + debounce); igual
      // la sincronización externa por tenant:entidad:id.
      policy:
        name === JOB_NAMES.reply || name === JOB_NAMES.externalSync
          ? 'stately'
          : SCHEDULES.some((s) => s.name === name)
            ? 'singleton'
            : 'standard',
    })
  }
  // Colas de multimedia: la API solo encola; las consume el servicio `media`.
  await ensureMediaQueues(boss)
  // Permisos del rol `app_media` sobre esas colas (las tablas de pg-boss son de app_admin). Si
  // falla, la API sigue: media no arrancará y su salud lo dirá.
  await grantMediaQueueAccess(deps.dbs.admin).then(
    (r) => r === 'no-role' && log.warn('rol app_media inexistente: falta la migración 0130'),
    (err: unknown) => log.error({ err }, 'no se pudieron conceder las colas al rol app_media'),
  )
  for (const [name, handler] of Object.entries(handlers)) {
    await boss.work(
      name,
      {
        localConcurrency:
          name === JOB_NAMES.inbound
            ? 4
            : name === JOB_NAMES.reply
              ? deps.env.JOB_REPLY_CONCURRENCY
              : 2,
        // con los reintentos del trabajo para saber cuándo es el ÚLTIMO (cola muerta).
        includeMetadata: true as const,
        // la ventana del turno se mide en segundos; el sondeo por defecto (2 s) la alargaba.
        ...(name === JOB_NAMES.reply
          ? { pollingIntervalSeconds: deps.env.JOB_REPLY_POLL_SECONDS }
          : name === JOB_NAMES.inbound
            ? { pollingIntervalSeconds: deps.env.JOB_INBOUND_POLL_SECONDS }
            : {}),
      },
      async (jobs: JobWithMetadata<Record<string, unknown>>[]) => {
        for (const job of jobs) {
          try {
            await handler(job.data)
          } catch (err) {
            // pg-boss reintenta y solo guarda el error en `pgboss.job.output` (que el
            // reintento sobrescribe): sin esta línea los fallos de un trabajo no se veían en
            // ningún registro (un mensaje de WhatsApp sin respuesta no dejaba rastro).
            const last = job.retryCount >= job.retryLimit
            log.error(
              { err, job: name, jobId: job.id, retry: job.retryCount },
              last
                ? 'trabajo fallido sin más reintentos'
                : 'trabajo fallido; pg-boss lo reintentará',
            )
            // el último intento = cola muerta (monitor del panel + aviso).
            if (last) {
              const data = job.data as { tenantId?: unknown }
              await reportDeadLetter(deps, {
                source: 'job',
                kind: name,
                tenantId: typeof data.tenantId === 'string' ? data.tenantId : null,
                error: err instanceof Error ? err.message : String(err),
                ref: job.id,
              })
            }
            throw err
          }
        }
      },
    )
  }
  for (const s of SCHEDULES) await boss.schedule(s.name, s.cron, {}, { tz: 'UTC' })

  deps.integrations.queue = bossQueue(boss)
  const stopOutbox = startOutboxLoop(deps)
  const stopWebhooks = startWebhookLoop(deps)
  // Salud de la cola para /health: una consulta real por el pool de pg-boss y workers vivos.
  const heartbeat = startHeartbeat(
    async () => {
      if (!(await boss.getQueue(JOB_NAMES.outbox))) throw new Error('cola outbox inexistente')
      if (boss.getWipData().length === 0) throw new Error('pg-boss sin workers activos')
    },
    {
      intervalMs: 15_000,
      timeoutMs: 5_000,
      onFailure: (err) => log.error({ err }, 'salud: pg-boss no responde'),
      onRecover: () => log.info('salud: pg-boss responde de nuevo'),
    },
  )
  await heartbeat.beat()
  deps.jobsHealth = heartbeat.status
  log.info('jobs iniciados (pg-boss)')
  return {
    async stop() {
      heartbeat.stop()
      await stopOutbox()
      await stopWebhooks()
      await boss.stop({ graceful: true, timeout: 10_000 })
    },
  }
}
