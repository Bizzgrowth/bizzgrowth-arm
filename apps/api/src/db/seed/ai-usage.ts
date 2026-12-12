import {
  aiAlertTargets,
  aiFailureIncidents,
  aiUsageDaily,
  aiUsageMonthly,
  aiUsageTurns,
} from '../schema'
import { at, type SeedCtx } from './context'

/**
 * consumo de la IA de ejemplo (turnos de WhatsApp y del chat de prueba con la v2 publicada
 * del asistente, sus totales del mes y del día por proveedor y modelo) para los dos tenants: el panel muestra cifras y las
 * pruebas de RLS tienen filas de ambos. Idempotente (ids deterministas / clave primaria).
 */
export async function seedAiUsage(ctx: SeedCtx) {
  const { tx, id, tenantId, base } = ctx
  const versionId = id('assistant:v2')
  const turns = [
    {
      key: 'usage:1',
      days: -2,
      source: 'whatsapp',
      tin: 5200,
      tout: 310,
      tools: ['buscar_propiedades'],
    },
    {
      key: 'usage:2',
      days: -1,
      source: 'whatsapp',
      tin: 6100,
      tout: 280,
      tools: ['solicitar_cita'],
    },
    { key: 'usage:3', days: -1, source: 'test', tin: 4800, tout: 190, tools: [] },
  ] as const
  await tx
    .insert(aiUsageTurns)
    .values(
      turns.map((u) => ({
        id: id(u.key),
        tenantId,
        occurredAt: at(base, u.days),
        source: u.source,
        configVersionId: versionId,
        configVersionNumber: 2,
        configMode: 'published',
        model: 'gemini-3.1-flash-lite',
        provider: 'gemini',
        tokensIn: u.tin,
        tokensOut: u.tout,
        tokensThought: 40,
        tokensCached: 1200,
        rounds: u.tools.length + 1,
        toolCalls: u.tools.length,
        tools: [...u.tools],
        durationMs: 1800,
        outcome: 'ok',
      })),
    )
    .onConflictDoNothing()
  // Mes de la fecha base en Bogotá (UTC−5, sin horario de verano).
  const local = new Date(base - 5 * 3_600_000)
  const period = `${local.toISOString().slice(0, 7)}-01`
  for (const source of ['whatsapp', 'test'] as const) {
    const rows = turns.filter((u) => u.source === source)
    await tx
      .insert(aiUsageMonthly)
      .values({
        tenantId,
        period,
        source,
        model: 'gemini-3.1-flash-lite',
        turns: rows.length,
        tokensIn: rows.reduce((n, u) => n + u.tin, 0),
        tokensOut: rows.reduce((n, u) => n + u.tout, 0),
        tokensThought: 40 * rows.length,
        tokensCached: 1200 * rows.length,
        toolCalls: rows.reduce((n, u) => n + u.tools.length, 0),
        durationMs: 1800 * rows.length,
      })
      .onConflictDoNothing()
  }
  // el mismo consumo por día local (Bogotá), origen, proveedor y modelo.
  for (const u of turns) {
    const day = new Date(at(base, u.days).getTime() - 5 * 3_600_000).toISOString().slice(0, 10)
    await tx
      .insert(aiUsageDaily)
      .values({
        tenantId,
        day,
        source: u.source,
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite',
        turns: 1,
        tokensIn: u.tin,
        tokensOut: u.tout,
        tokensThought: 40,
        tokensCached: 1200,
      })
      .onConflictDoNothing()
  }
  // un destino de los avisos «la IA no pudo responder» (correo ficticio de pruebas, apagado)
  // y una falla ya cerrada sin aviso pendiente (para que la RLS tenga filas de ambos tenants).
  await tx
    .insert(aiAlertTargets)
    .values({
      id: id('ai-alert:email'),
      tenantId,
      kind: 'email',
      value: `ia-avisos@${ctx.t.slug}.test`,
      label: 'Gerencia (ejemplo)',
      enabled: false,
    })
    .onConflictDoNothing()
  await tx
    .insert(aiFailureIncidents)
    .values({
      tenantId,
      kind: 'deadline',
      reason: 'La IA tardó demasiado en responder (plazo vencido).',
      openedAt: at(base, -3),
      windowStart: at(base, -3),
      lastFailureAt: at(base, -3),
      pending: 0,
      total: 1,
    })
    .onConflictDoNothing()
}
