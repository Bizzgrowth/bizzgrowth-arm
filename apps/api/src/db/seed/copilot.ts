import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import {
  aiAlertTargets,
  copilotActions,
  copilotImageEvents,
  copilotImages,
  copilotMedia,
  copilotMembers,
  copilotMessages,
  copilotPairingCodes,
  copilotTurnTraces,
  copilotVideos,
  copilotVoiceCalls,
  copilotVoicePins,
  copilotVoiceSettings,
  messageFormats,
  propertyMedia,
} from '../schema'
import { at, type SeedCtx } from './context'

/**
 * copiloto del equipo de ejemplo para los dos tenants (las pruebas de RLS exigen filas de
 * ambos en cada tabla de tenant). Un grupo ficticio con el tema «Copiloto del equipo» (apagado),
 * una persona autorizada vinculada al admin, un código de vinculación ya usado, una
 * propuesta ya cancelada, un pedido y su respuesta,
 * y la portada del catálogo como foto que entró por el copiloto (ya avisada). Números e ids de
 * grupo ficticios. Idempotente (ids deterministas).
 */
export async function seedCopilot(ctx: SeedCtx, adminId: string) {
  const { tx, t, id, tenantId, base } = ctx
  // Id de grupo ficticio estable por tenant (formato `…@g.us`).
  const group = `1203630000${String(Number.parseInt(id('copilot:group').slice(0, 8), 16) % 1e8).padStart(8, '0')}@g.us`
  const targetId = id('copilot:target')
  const memberId = id('copilot:member')
  await tx
    .insert(aiAlertTargets)
    .values({
      id: targetId,
      tenantId,
      kind: 'group',
      value: group,
      label: 'Equipo (copiloto de ejemplo)',
      enabled: false,
      topics: ['copilot'],
    })
    .onConflictDoNothing()
  await tx
    .insert(copilotMembers)
    .values({
      id: memberId,
      tenantId,
      name: 'Coordinación (ejemplo)',
      phone: `${t.phonePrefix}7770001`,
      status: 'authorized',
      canQuery: true,
      canEdit: true,
      userId: adminId,
      lastSeenAt: at(base, -1),
      createdBy: adminId,
      updatedBy: adminId,
    })
    .onConflictDoNothing()
  // un código de vinculación ya usado (solo su hash: ningún código en claro en el seed).
  await tx
    .insert(copilotPairingCodes)
    .values({
      id: id('copilot:pairing:0'),
      tenantId,
      memberId,
      codeHash: createHash('sha256').update(id('copilot:pairing:0')).digest('hex'),
      status: 'used',
      expiresAt: at(base, -1, 0.25),
      usedAt: at(base, -1, 0.2),
      createdBy: adminId,
      createdAt: at(base, -1, 0.3),
    })
    .onConflictDoNothing()
  await tx
    .insert(copilotActions)
    .values({
      id: id('copilot:action:0'),
      tenantId,
      targetId,
      chat: group,
      memberId,
      kind: 'edit_property',
      payload: {
        ops: [],
        ai: [],
        summary: '✏️ Habitaciones: 2 → *3* (ejemplo cancelado)',
      },
      status: 'cancelled',
      expiresAt: at(base, -1, 0.2),
      resolvedAt: at(base, -1, 0.1),
      result: 'cancelada por la persona',
    })
    .onConflictDoNothing()
  await tx
    .insert(copilotMessages)
    .values([
      {
        id: id('copilot:message:in'),
        tenantId,
        chat: group,
        memberId,
        direction: 'in',
        providerMessageId: `seed-in-${t.slug}`,
        senderPhone: `${t.phonePrefix}7770001`,
        senderName: 'Coordinación (ejemplo)',
        text: '¿Qué apartamentos tenemos activos en la zona norte?',
        status: 'handled',
        createdAt: at(base, -1),
      },
      {
        id: id('copilot:message:out'),
        tenantId,
        chat: group,
        direction: 'out',
        providerMessageId: `seed-out-${t.slug}`,
        text: `Tenemos varios activos en ${t.city}; te paso la lista por zona si quieres.`,
        status: 'sent',
        createdAt: at(base, -1, 0.01),
      },
    ])
    .onConflictDoNothing()
  // la traza de la IA de ese pedido (solo metadatos), para la vista Bandeja › Copiloto.
  await tx
    .insert(copilotTurnTraces)
    .values({
      id: id('copilot:trace:turn'),
      tenantId,
      chat: group,
      memberId,
      requestId: `seed-in-${t.slug}`,
      kind: 'turn',
      trace: {
        steps: [
          { step: 'copilot_ai', status: 'ok', details: { model: 'ejemplo' }, at: 900 },
          { step: 'copilot_turn', status: 'ok', details: { intent: 'answer' }, at: 1000 },
        ],
      },
      durationMs: 1000,
      createdAt: at(base, -1, 0.005),
    })
    .onConflictDoNothing()
  // llamadas de voz del copiloto (apagadas, sin credenciales): un PIN ficticio (solo su
  // hash) y una llamada ya terminada, para que la Bandeja › Copiloto y las pruebas de RLS tengan
  // filas de ambos tenants.
  await tx
    .insert(copilotVoiceSettings)
    .values({ id: id('copilot:voice:settings'), tenantId, enabled: false })
    .onConflictDoNothing()
  await tx
    .insert(copilotVoicePins)
    .values({
      memberId,
      tenantId,
      pinHash: createHash('sha256').update(id('copilot:voice:pin')).digest('hex'),
    })
    .onConflictDoNothing()
  await tx
    .insert(copilotVoiceCalls)
    .values({
      id: id('copilot:voice:call'),
      tenantId,
      conversationId: `seed-call-${t.slug}`,
      memberId,
      caller: `${t.phonePrefix}7770001`,
      status: 'ended',
      pinAttempts: 1,
      pinVerifiedAt: at(base, -1, 0.004),
      requests: 1,
      startedAt: at(base, -1, 0.004),
      endedAt: at(base, -1, 0.003),
      durationSecs: 95,
      transcript: [
        { role: 'user', text: '¿Qué citas tenemos mañana?' },
        { role: 'agent', text: 'Mañana hay dos visitas, a las 9 y a las 11.' },
      ],
    })
    .onConflictDoNothing()
  // «Imágenes con IA» encendido en los datos de ejemplo (en producción lo enciende el admin;
  // el «Modelo para imágenes» lo configura la plataforma) y una vista previa ya VENCIDA (registro
  // sin archivo), para la RLS de las tablas nuevas con filas de ambas inmobiliarias.
  await tx
    .insert(messageFormats)
    .values({ tenantId, kind: 'copilot_images', config: { enabled: true } })
    .onConflictDoNothing()
  const imageId = id('copilot:image:0')
  await tx
    .insert(copilotImages)
    .values({
      id: imageId,
      tenantId,
      memberId,
      chat: group,
      number: 1,
      kind: 'edit',
      status: 'preview',
      rootId: imageId,
      sourceKind: 'none',
      instruction: 'más luz (ejemplo)',
      instructions: ['más luz (ejemplo)'],
      category: 'cosmetic',
      aspectRatio: '4:3',
      width: 1200,
      height: 896,
      model: 'gemini-nano-banana-2.1',
      createdAt: at(base, -40),
    })
    .onConflictDoNothing()
  await tx
    .insert(copilotImageEvents)
    .values({ id: id('copilot:image:0:expired'), tenantId, imageId, kind: 'expired' })
    .onConflictDoNothing()
  // un video para estados ya enviado (registro sin archivo), para la RLS de `copilot_videos`.
  const videoId = id('copilot:video:0')
  await tx
    .insert(copilotVideos)
    .values({
      id: videoId,
      tenantId,
      memberId,
      chat: group,
      replyTo: group,
      status: 'sent',
      options: { photos: [1, 2, 3], seconds: 15, highlight: null },
      storageKey: `${tenantId}/whatsapp/copilot-videos/${videoId}.mp4`,
      durationMs: 15_000,
      createdAt: at(base, -40),
      finishedAt: at(base, -40),
    })
    .onConflictDoNothing()
  // La portada del catálogo (si se sembró) como foto que entró por el copiloto, ya avisada.
  const [cover] = await tx
    .select({ id: propertyMedia.id })
    .from(propertyMedia)
    .where(eq(propertyMedia.id, id('media:cover')))
  if (!cover) return
  await tx
    .insert(copilotMedia)
    .values({
      mediaId: cover.id,
      tenantId,
      memberId,
      chat: group,
      memberName: 'Coordinación (ejemplo)',
      propertyTitle: 'Portada del catálogo (ejemplo)',
      position: 1,
      notifiedAt: at(base, -1),
      createdAt: at(base, -1),
    })
    .onConflictDoNothing()
}
