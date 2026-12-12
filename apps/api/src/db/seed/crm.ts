import { APPOINTMENT_STATUSES, LEAD_SOURCES, LEAD_STATUSES } from '@inmobiliaria/contracts'
import {
  appointmentSeen,
  appointments,
  assistantVoice,
  conversationContext,
  conversationReads,
  conversations,
  escalationAttachments,
  escalations,
  leadMemory,
  leadMerges,
  leadNotes,
  leadPropertyViews,
  leads,
  leadVoices,
  messages,
} from '../schema'
import { at, pad5, type SeedCtx } from './context'
import { seedMediaUrl } from './images'

/** Orígenes del seed (`advisor` se suma al final del enum; el seed conserva sus filas). */
const SEED_SOURCES = LEAD_SOURCES.filter((s) => s !== 'advisor')

/** Leads, conversaciones, memoria, vistas, citas y escalaciones del tenant. */
export async function seedCrm(
  ctx: SeedCtx,
  refs: { agentId: string; adminId: string; ownerIds: string[]; propertyIds: string[] },
) {
  const { tx, t, id, tenantId, base } = ctx
  const { agentId, adminId, ownerIds, propertyIds } = refs
  // --- Leads: uno por estado ---
  const leadNames = [
    'Carlos Gómez',
    'Ana María Torres',
    'Felipe Ramírez',
    'Juliana Castro',
    'Mateo Vargas',
    'Sofía Herrera',
    'Diego Morales',
  ]
  const leadIds: string[] = []
  for (const [i, status] of LEAD_STATUSES.entries()) {
    const lid = id(`lead:${status}`)
    leadIds.push(lid)
    await tx
      .insert(leads)
      .values({
        id: lid,
        tenantId,
        phone: `${t.phonePrefix}20000${i + 10}`,
        name: leadNames[i] ?? `Cliente ${i + 1}`,
        nameSource: 'client',
        email: `cliente${i + 1}@correo.test`,
        status,
        score: Math.min(100, 15 * i + 10),
        source: SEED_SOURCES[i % SEED_SOURCES.length] ?? 'whatsapp',
        preferences: {
          operation_type: i % 2 === 0 ? 'sale' : 'rent',
          city: t.city,
          bedrooms_min: 2,
        },
        assignedTo: i % 2 === 0 ? agentId : adminId,
        tags: i < 3 ? ['bot'] : [],
        notes: status === 'lost' ? 'Compró con otra inmobiliaria.' : null,
        lastContactAt: at(base, -i),
        conversationSummary: `Interesado en ${i % 2 === 0 ? 'comprar' : 'arrendar'} en ${t.city}.`,
      })
      .onConflictDoNothing()
  }

  // --- Conversaciones y mensajes (5 primeros leads) ---
  const conversationIds: string[] = []
  for (let i = 0; i < 5; i++) {
    const leadId = leadIds[i]
    if (!leadId) continue
    const cid = id(`conversation:${i}`)
    conversationIds.push(cid)
    const paused = i === 3
    await tx
      .insert(conversations)
      .values({
        id: cid,
        tenantId,
        leadId,
        status: paused ? 'escalated' : i === 4 ? 'closed' : 'active',
        botPaused: paused,
        botPausedAt: paused ? at(base, -1) : null,
        botPausedReason: paused ? 'Cliente pidió hablar con un asesor' : null,
        startedAt: at(base, -i - 2),
      })
      .onConflictDoNothing()
    type Line = ['user' | 'assistant', string]
    // El lead 4 (en negociación) tiene una sugerencia de cierre (seed/lead-review.ts): su
    // conversación termina con la evidencia (mensaje 2), coherente con el motivo.
    const ending: Line[] =
      i === 4
        ? [
            ['user', 'Ya lo decidí: me quedo con el apartamento. ¿Cuándo firmamos el contrato?'],
            ['assistant', '¡Qué buena noticia! Le aviso a tu asesor para coordinar la firma.'],
          ]
        : [
            ['user', 'Para arrendar, de 2 o 3 habitaciones'],
            [
              'assistant',
              'Tengo algunas opciones que te pueden interesar. ¿Te las envío con fotos?',
            ],
          ]
    const script: Line[] = [
      ['user', `Hola, busco un inmueble en ${t.city}`],
      ['assistant', `¡Hola! Con gusto te ayudo. ¿Buscas para comprar o arrendar en ${t.city}?`],
      ...ending,
    ]
    for (const [j, [role, content]] of script.entries()) {
      await tx
        .insert(messages)
        .values({
          id: id(`conversation:${i}:msg:${j}`),
          tenantId,
          conversationId: cid,
          role,
          content,
          whatsappMessageId: role === 'user' ? `seed-${t.key}-${i}-${j}` : null,
          tokensUsed: role === 'assistant' ? 120 : 0,
          createdAt: at(base, -i - 2, j),
        })
        .onConflictDoNothing()
    }
  }
  const firstConversation = conversationIds[0]
  if (firstConversation) {
    await tx
      .insert(conversationContext)
      .values({
        conversationId: firstConversation,
        tenantId,
        shownPropertyIds: propertyIds.slice(0, 2),
        mediaSent: { [propertyIds[0] ?? '']: at(base, -1).toISOString() },
        lastSearch: { operation_type: 'rent', city: t.city },
      })
      .onConflictDoNothing()
    // el administrador ya leyó la primera conversación (estado personal de la bandeja).
    await tx
      .insert(conversationReads)
      .values({
        userId: adminId,
        conversationId: firstConversation,
        tenantId,
        lastReadAt: at(base, 0),
      })
      .onConflictDoNothing()
  }

  // --- Memoria del asistente (perfil + resumen) del primer lead ---
  const firstLead = leadIds[0]
  if (firstLead) {
    await tx
      .insert(leadMemory)
      .values({
        leadId: firstLead,
        tenantId,
        summary: `- Busca arrendar en ${t.city}, de 2 o 3 habitaciones.`,
        profile: { operation_type: 'rent', city: t.city, bedrooms_min: 2 },
      })
      .onConflictDoNothing()
    // Ese cliente también escribió por Instagram y un admin unió los dos leads (alias).
    await tx
      .insert(leadMerges)
      .values({
        id: id('lead-merge:ig'),
        tenantId,
        primaryLeadId: firstLead,
        mergedLeadId: id('lead-merge:ig:lead'),
        channel: 'instagram',
        channelUserId: `seed-igsid-${t.key}`,
        channelHandle: `@cliente.${t.key}`,
        mergedName: null,
        moved: {
          conversations: 1,
          messages: 2,
          appointments: 0,
          escalations: 0,
          propertyViews: 0,
          memory: false,
        },
      })
      .onConflictDoNothing()
  }

  // --- Vistas de propiedades por lead ---
  for (let i = 0; i < 4; i++) {
    const leadId = leadIds[i]
    const propertyId = propertyIds[i]
    if (!leadId || !propertyId) continue
    await tx
      .insert(leadPropertyViews)
      .values({
        id: id(`view:${i}`),
        tenantId,
        leadId,
        propertyId,
        source: i % 2 === 0 ? 'bot' : 'manual',
        viewedAt: at(base, -i),
      })
      .onConflictDoNothing()
  }

  // --- Notas del equipo: con su autor y fecha ---
  const nameOf = (key: string) => t.users.find((u) => u.key === key)?.fullName ?? 'Equipo'
  const noteRows = [
    {
      n: 0,
      by: agentId,
      who: 'agent',
      days: -3,
      body: 'Pidió ver primero los de Laureles; llamar después de las 6 p. m.',
    },
    {
      n: 0,
      by: adminId,
      who: 'admin',
      days: -1,
      body: 'Confirmado el presupuesto: hasta $3,5 M mensuales.',
    },
    {
      n: 1,
      by: agentId,
      who: 'agent',
      days: -2,
      body: 'Viaja fuera de la ciudad hasta el viernes.',
    },
  ]
  for (const [i, note] of noteRows.entries()) {
    const leadId = leadIds[note.n]
    if (!leadId) continue
    await tx
      .insert(leadNotes)
      .values({
        id: id(`lead-note:${i}`),
        tenantId,
        leadId,
        authorId: note.by,
        authorName: nameOf(note.who),
        body: note.body,
        createdAt: at(base, note.days, 9),
      })
      .onConflictDoNothing()
  }

  // --- ajustes de voz apagados (sin voces) y la voz fija de un cliente de ejemplo ---
  await tx
    .insert(assistantVoice)
    .values({ id: id('assistant-voice'), tenantId, config: { enabled: false } })
    .onConflictDoNothing()
  const voiceLead = leadIds[0]
  if (voiceLead) {
    await tx
      .insert(leadVoices)
      .values({ leadId: voiceLead, tenantId, voiceId: 'voz_demo', voiceName: 'Voz de ejemplo' })
      .onConflictDoNothing()
  }

  // --- Citas: una por estado (incluye pending_approval con token) ---
  for (const [i, status] of APPOINTMENT_STATUSES.entries()) {
    const leadId = leadIds[i % leadIds.length]
    if (!leadId) continue
    const past = status === 'completed' || status === 'no_show' || status === 'cancelled'
    await tx
      .insert(appointments)
      .values({
        id: id(`appointment:${status}`),
        tenantId,
        leadId,
        propertyId: propertyIds[i] ?? null,
        scheduledAt: at(base, past ? -(i + 1) : i + 1, 10),
        durationMinutes: 60,
        status,
        assignedTo: agentId,
        notes: `Cita de ejemplo (${status})`,
        approvalToken: status === 'pending_approval' ? id('appointment:approval-token') : null,
        ownerNotifiedAt: status === 'pending_approval' ? at(base, 0) : null,
        reminder24hSent: past,
        reminder1hSent: past,
      })
      .onConflictDoNothing()
  }

  // el asesor ya vio las citas de ejemplo (marca personal «visto hasta»); el admin no
  // tiene marca y las ve como nuevas (las creó el sistema), así el contador se ve en el panel.
  await tx
    .insert(appointmentSeen)
    .values({ userId: agentId, tenantId, seenAt: new Date() })
    .onConflictDoNothing()

  // --- Escalaciones (ticket explícito => idempotente) ---
  const escalationRows = [
    {
      key: 'e1',
      status: 'open',
      priority: 'high',
      origin: 'automatic',
      reason: 'cliente_solicita_humano',
      category: null,
    },
    {
      key: 'e2',
      status: 'in_progress',
      priority: 'normal',
      origin: 'manual',
      reason: 'mantenimiento',
      category: 'plomeria',
    },
    {
      key: 'e3',
      status: 'resolved',
      priority: 'critical',
      origin: 'manual',
      reason: 'mantenimiento',
      category: 'electricidad',
    },
  ] as const
  for (const [i, e] of escalationRows.entries()) {
    const eid = id(`escalation:${e.key}`)
    await tx
      .insert(escalations)
      .values({
        id: eid,
        tenantId,
        ticketNumber: `ESC-${pad5(i + 1)}`,
        leadId: leadIds[i + 1] ?? null,
        conversationId: conversationIds[i + 1] ?? null,
        propertyId: propertyIds[i] ?? null,
        providerId: e.category ? (ownerIds[0] ?? null) : null,
        reason: e.reason,
        reasonDetail: 'Escalación de ejemplo del seed',
        problemCategory: e.category,
        priority: e.priority,
        status: e.status,
        origin: e.origin,
        reporterName: leadNames[i + 1] ?? null,
        assignedTo: e.status === 'open' ? null : agentId,
        assignedAt: e.status === 'open' ? null : at(base, -1),
        resolvedAt: e.status === 'resolved' ? at(base, 0) : null,
        resolutionNotes: e.status === 'resolved' ? 'Se envió técnico.' : null,
        history: [
          { at: at(base, -2).toISOString(), action: 'created', by: null, by_name: 'Empleado IA' },
        ],
      })
      .onConflictDoNothing()
    if (i === 1) {
      await tx
        .insert(escalationAttachments)
        .values({
          id: id(`escalation:${e.key}:attachment`),
          tenantId,
          escalationId: eid,
          fileUrl: seedMediaUrl('casa-exterior-02'),
          mimeType: 'image/webp',
          sizeBytes: 69_996,
          uploadedBy: agentId,
        })
        .onConflictDoNothing()
    }
  }
  return { leadIds, leadNames }
}
