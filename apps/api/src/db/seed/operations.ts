import { AUTOMATION_TYPES } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import {
  apiKeys,
  auditLog,
  availabilityInquiries,
  dashboardChatMessages,
  documentChunks,
  documents,
  excludedContacts,
  inboundDedup,
  integrationSettings,
  monitorProcessLogs,
  monitorTestRuns,
  notificationLogs,
  outboxEvents,
  pendingMessages,
  subscriptions,
  tenantAutomations,
  tenantUsage,
  webhookDeliveries,
  webhookEndpoints,
  whatsappChannels,
  whatsappNumbers,
  whatsappReception,
} from '../schema'
import { at, type SeedCtx } from './context'
import { sha256Hex } from './ids'

/**
 * Configuración y registros operativos del tenant: automatizaciones, canal, integraciones,
 * facturación, claves, webhooks, documentos, notificaciones, cola, monitor,
 * chat del dashboard, cuotas y auditoría.
 */
export async function seedOperations(
  ctx: SeedCtx,
  refs: {
    agentId: string
    adminId: string
    ownerIds: string[]
    propertyIds: string[]
    leadIds: string[]
    leadNames: string[]
  },
) {
  const { tx, t, id, tenantId, base } = ctx
  const { adminId, propertyIds, leadIds, leadNames } = refs
  // --- Automatizaciones, excluidos, canal de WhatsApp, integraciones ---
  for (const [i, type] of AUTOMATION_TYPES.entries()) {
    await tx
      .insert(tenantAutomations)
      .values({ id: id(`automation:${type}`), tenantId, type, enabled: i < 3, config: {} })
      .onConflictDoNothing()
  }
  for (const [i, name] of ['Proveedor de internet', 'Familiar del asesor'].entries()) {
    await tx
      .insert(excludedContacts)
      .values({
        id: id(`excluded:${i}`),
        tenantId,
        phone: `${t.phonePrefix}90000${i}`,
        name,
        reason: 'No es cliente',
        createdBy: adminId,
      })
      .onConflictDoNothing()
  }
  // Evento ya procesado (historial de ejemplo; el dispatcher ignora los procesados).
  await tx
    .insert(outboxEvents)
    .values({
      id: id('outbox:seed'),
      tenantId,
      type: 'lead.bot_unpaused',
      payload: { leadId: null, conversationId: null, seed: true },
      processedAt: new Date(),
    })
    .onConflictDoNothing()
  // la vía Evolution es de una bandeja (número sin identificar, predeterminado). Solo si no
  // existe aún (en una base ya migrada la creó el relleno 0302).
  const [route] = await tx
    .select({ id: whatsappChannels.id })
    .from(whatsappChannels)
    .where(eq(whatsappChannels.id, id('whatsapp:evolution')))
  if (!route) {
    await tx
      .insert(whatsappNumbers)
      .values({ id: id('whatsapp:number'), tenantId, name: 'WhatsApp principal', isDefault: true })
    await tx.insert(whatsappChannels).values({
      id: id('whatsapp:evolution'),
      tenantId,
      numberId: id('whatsapp:number'),
      provider: 'evolution',
      name: 'WhatsApp principal',
      status: 'disconnected',
      externalId: t.slug,
    })
    await tx
      .update(whatsappNumbers)
      .set({ activeChannelId: id('whatsapp:evolution') })
      .where(eq(whatsappNumbers.id, id('whatsapp:number')))
  }
  // salud de recepción de la vía (recibe con normalidad; sin incidente).
  await tx
    .insert(whatsappReception)
    .values({ channelId: id('whatsapp:evolution'), tenantId, lastInboundEventAt: at(base, -1) })
    .onConflictDoNothing()
  await tx
    .insert(integrationSettings)
    .values({
      id: id('integration:email'),
      tenantId,
      kind: 'email',
      enabled: false,
      config: { from_name: t.name },
    })
    .onConflictDoNothing()

  // --- Facturación, claves API (inutilizables), documentos RAG ---
  await tx
    .insert(subscriptions)
    .values({
      id: id('subscription'),
      tenantId,
      stripeCustomerId: `cus_seed_${t.key}`,
      plan: 'esencial',
      status: 'trialing',
      trialEnd: at(base, 14),
    })
    .onConflictDoNothing()
  await tx
    .insert(apiKeys)
    .values({
      id: id('api-key'),
      tenantId,
      name: 'Clave de ejemplo (inutilizable)',
      keyHash: sha256Hex(id('api-key:raw')),
      keyPrefix: `seed${t.key.slice(0, 4)}`,
      scopes: ['read'],
      isActive: false,
      label: 'seed',
      createdBy: adminId,
    })
    .onConflictDoNothing()
  // Webhook saliente de ejemplo: desactivado y con secreto inutilizable (hay que rotarlo).
  await tx
    .insert(webhookEndpoints)
    .values({
      id: id('webhook-endpoint'),
      tenantId,
      url: `https://example.com/webhooks/${t.slug}`,
      description: 'Ejemplo (inutilizable): rota el secreto para usarlo',
      events: ['lead.created', 'appointment.created'],
      status: 'disabled',
      disabledReason: 'manual',
      disabledAt: new Date(base),
      secretEncrypted: 'seed-inutilizable',
      secretPrefix: 'seed0000',
      createdBy: adminId,
    })
    .onConflictDoNothing()
  await tx
    .insert(webhookDeliveries)
    .values({
      id: id('webhook-delivery'),
      tenantId,
      endpointId: id('webhook-endpoint'),
      eventId: `seed-${t.key}`,
      eventType: 'lead.created',
      status: 'dead',
      attempts: 1,
      lastError: 'Ejemplo del seed',
      nextAttemptAt: null,
      completedAt: new Date(base),
    })
    .onConflictDoNothing()
  const docId = id('document:faq')
  await tx
    .insert(documents)
    .values({
      id: docId,
      tenantId,
      filename: 'preguntas-frecuentes.pdf',
      fileUrl: `/media/${t.slug}/documents/preguntas-frecuentes.pdf`,
      fileSize: 48_000,
      mimeType: 'application/pdf',
      status: 'ready',
      chunkCount: 2,
    })
    .onConflictDoNothing()
  const chunks = [
    `${t.name} cobra una comisión del 3% sobre el valor de venta.`,
    'Para arrendar se requiere codeudor o póliza de arrendamiento.',
  ]
  for (const [i, content] of chunks.entries()) {
    // Sin embedding: se calcula con el servicio de IA al reprocesar el documento.
    await tx
      .insert(documentChunks)
      .values({
        id: id(`document:faq:chunk:${i}`),
        documentId: docId,
        tenantId,
        content,
        chunkIndex: i,
      })
      .onConflictDoNothing()
  }

  // --- Registros operativos (notificaciones, cola, monitor, chat del dashboard, auditoría) ---
  await tx
    .insert(notificationLogs)
    .values([
      {
        id: id('notification:1'),
        tenantId,
        channel: 'evolution_whatsapp',
        templateName: 'recordatorio_cita_24h',
        recipientPhone: `${t.phonePrefix}2000010`,
        recipientName: leadNames[0] ?? null,
        recipientType: 'client',
        relatedType: 'appointment',
        relatedId: id('appointment:confirmed'),
        status: 'sent',
      },
      {
        id: id('notification:2'),
        tenantId,
        channel: 'email',
        templateName: 'escalacion_nueva',
        recipientName: t.users[0]?.fullName ?? null,
        recipientType: 'admin',
        relatedType: 'escalation',
        relatedId: id('escalation:e1'),
        status: 'failed',
        errorMessage: 'SMTP no configurado',
      },
    ])
    .onConflictDoNothing()
  await tx
    .insert(pendingMessages)
    .values([
      {
        id: id('pending:1'),
        tenantId,
        leadId: leadIds[0] ?? null,
        channelId: id('whatsapp:evolution'),
        phone: `${t.phonePrefix}2000010`,
        phoneRaw: `${t.phonePrefix}2000010@s.whatsapp.net`.replace('+', ''),
        instance: t.slug,
        role: 'assistant',
        content: 'Mensaje pendiente de reenvío (seed)',
        failureType: 'send_whatsapp',
        retryCount: 1,
        lastError: 'Canal desconectado',
        status: 'pending',
        nextRetryAt: at(base, 0, 1),
      },
      {
        id: id('pending:2'),
        tenantId,
        phone: `${t.phonePrefix}2000011`,
        phoneRaw: `${t.phonePrefix}2000011@s.whatsapp.net`.replace('+', ''),
        instance: t.slug,
        role: 'user',
        content: 'Mensaje que agotó reintentos (seed)',
        failureType: 'log_conversation',
        retryCount: 5,
        status: 'dead',
      },
    ])
    .onConflictDoNothing()
  await tx
    .insert(monitorProcessLogs)
    .values(
      ['webhook_received', 'ai_response', 'whatsapp_sent'].map((step, i) => ({
        id: id(`monitor:log:${i}`),
        tenantId,
        phone: `${t.phonePrefix}2000010`,
        leadId: leadIds[0] ?? null,
        whatsappMsgId: `seed-${t.key}-0-0`,
        step,
        status: 'ok',
        durationMs: 120 * (i + 1),
        details: { seed: true },
        loggedAt: at(base, -1, i),
      })),
    )
    .onConflictDoNothing()
  await tx
    .insert(monitorTestRuns)
    .values({
      id: id('monitor:run:1'),
      tenantId,
      startedAt: at(base, -1),
      completedAt: at(base, -1, 1),
      status: 'passed',
      triggeredBy: 'manual',
      totalTests: 10,
      passedTests: 10,
      failedTests: 0,
      durationMs: 42_000,
      results: { seed: true },
    })
    .onConflictDoNothing()
  await tx
    .insert(dashboardChatMessages)
    .values([
      {
        id: id('dashchat:1'),
        tenantId,
        userId: adminId,
        role: 'user',
        content: '¿Cuántos leads nuevos tengo?',
      },
      {
        id: id('dashchat:2'),
        tenantId,
        userId: adminId,
        role: 'assistant',
        content: 'Tienes 1 lead nuevo.',
        sqlQuery: "SELECT count(*) FROM leads WHERE status = 'new'",
      },
    ])
    .onConflictDoNothing()
  await tx
    .insert(inboundDedup)
    .values({ provider: 'evolution', messageId: `seed-${t.key}-0-0`, tenantId })
    .onConflictDoNothing()
  // Consumo de cuotas (IA del panel) y una consulta de disponibilidad enviada al asesor.
  await tx
    .insert(tenantUsage)
    .values({ tenantId, metric: 'ai_requests', period: '2026-01-01', count: 3 })
    .onConflictDoNothing()
  if (propertyIds[0]) {
    await tx
      .insert(availabilityInquiries)
      .values({
        id: id('availability-inquiry:1'),
        tenantId,
        propertyId: propertyIds[0],
        leadId: leadIds[0] ?? null,
        inquiryDate: '2026-01-01',
      })
      .onConflictDoNothing()
  }
  // audit_log está encadenada con hash por un trigger BEFORE INSERT: un INSERT … ON CONFLICT
  // DO NOTHING avanzaría la cadena aunque no inserte. Se comprueba antes (seed idempotente).
  const [seeded] = await tx
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(eq(auditLog.id, id('audit:seed')))
  if (!seeded) {
    await tx.insert(auditLog).values({
      id: id('audit:seed'),
      tenantId,
      actorType: 'system',
      action: 'seed.applied',
      entity: 'tenant',
      entityId: tenantId,
      diff: { source: 'npm run db:seed' },
    })
  }
}
