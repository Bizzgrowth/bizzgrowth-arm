import { ok } from '@inmobiliaria/contracts'
import { and, eq, or } from 'drizzle-orm'
import { conversations, leads, properties, tenants } from '../../../db/schema'
import { errors } from '../../../lib/errors'
import { pauseForAbuse } from '../../messaging/abuse'
import { assistantSendable } from '../../messaging/assistant-media'
import {
  approximateLabel,
  propertyLocations,
  shareableAddress,
} from '../../messaging/location-privacy'
import { botPropertyStatus, isAvailableStatus } from '../../messaging/property-availability'
import { logStep, tenantInfo } from '../../messaging/store'
import { usableMediaUrls } from '../../property-media/whatsapp'
import { parseSettings } from '../../public/service'
import { assertTenant, requireTurn } from '../auth'
import * as s from '../schemas'
import { isFirstTurn, PAUSE_FIRST_TURN_TEXT } from './pause-guard'
import { botMediaFields, roomCount } from './properties'
import { resolvePropertyCode } from './property-lookup'
import {
  type BotRouteContext,
  type BotRouter,
  jsonBody,
  num,
  parse,
  propertyUnavailableBody,
} from './shared'
import { markSpamFromAgent } from './spam'

/*
 * Herramientas del «Empleado IA» (ver route-manifest.ts):
 *  - `get-property` (LECTURA): ficha completa de UNA propiedad ACTIVA y publicada, por id o
 *    código (también por su número o nombre, `property-lookup.ts`; varias activas →
 *    `matches` para elegir). Misma regla de ubicación que la búsqueda (aproximada salvo visita
 *    confirmada de ESTE lead), solo fotos/videos ya procesados, precio oculto si la inmobiliaria
 *    no los muestra (SEC-11) y NUNCA datos del propietario ni del asesor.
 *  - `get-tenant-info` (LECTURA): lo mismo que muestra el portal (`public_settings`), horario
 *    de atención y enlace al catálogo. Sin secretos ni ajustes internos.
 *  - `pause-conversation` (ESCRITURA, turno obligatorio): el asistente decide no contestar
 *    (otro bot, abuso, jailbreak insistente): pausa + nota interna + escalación (abuse/pause.ts).
 *    El turno termina sin enviar nada al cliente (la IA devuelve `skipped_reason: bot_paused`).
 *    en el PRIMER turno de la conversación se rechaza (409 + instrucción, `pause-guard.ts`).
 */

export function registerEmployeeRoutes(r: BotRouter, ctx: BotRouteContext) {
  const { deps, run, now, abs } = ctx
  r.post('/get-property', async (c) => {
    const body = parse(s.getPropertySchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const leadId = c.var.bot.turn?.leadId ?? null
    const out = await run(body.tenant_id, async (tx) => {
      let id = body.property_id
      if (!id) {
        // «305», «el 101» o «Reserva del Molino» además de la referencia exacta.
        const ref = await resolvePropertyCode(tx, body.tenant_id, body.property_code ?? '')
        if (ref.kind === 'none') return null
        if (ref.kind === 'unavailable') return { unavailable: ref.status }
        if (ref.kind === 'many') {
          const [t] = await tx
            .select({ publicSettings: tenants.publicSettings })
            .from(tenants)
            .where(eq(tenants.id, body.tenant_id))
          return { many: ref, showPrices: parseSettings(t?.publicSettings).show_prices }
        }
        id = ref.id
      }
      const match = eq(properties.id, id)
      const [p] = await tx
        .select({
          id: properties.id,
          code: properties.propertyCode,
          title: properties.title,
          description: properties.description,
          propertyType: properties.propertyType,
          operationType: properties.operationType,
          status: botPropertyStatus,
          price: properties.price,
          rentPrice: properties.rentPrice,
          adminFee: properties.adminFee,
          currency: properties.currency,
          city: properties.city,
          zone: properties.zone,
          bedrooms: properties.bedrooms,
          bathrooms: properties.bathrooms,
          parkingSpots: properties.parkingSpots,
          storageRooms: properties.storageRooms,
          totalArea: properties.totalArea,
          builtArea: properties.builtArea,
          yearBuilt: properties.yearBuilt,
          stratum: properties.stratum,
          amenities: properties.amenities,
          images: properties.images,
          videos: properties.videos,
          assistantMedia: properties.assistantMedia,
        })
        .from(properties)
        .where(and(eq(properties.tenantId, body.tenant_id), match))
        .limit(1)
      if (!p) return null
      if (!isAvailableStatus(p.status)) return { unavailable: p.status }
      const [t] = await tx
        .select({ slug: tenants.slug, publicSettings: tenants.publicSettings })
        .from(tenants)
        .where(eq(tenants.id, body.tenant_id))
      const usable = await usableMediaUrls(tx, body.tenant_id, [...p.images, ...p.videos])
      const loc = (await propertyLocations(tx, body.tenant_id, [p.id], leadId)).get(p.id)
      return {
        p,
        slug: t?.slug ?? '',
        showPrices: parseSettings(t?.publicSettings).show_prices,
        usable,
        loc,
      }
    })
    if (!out) throw errors.notFound('Propiedad')
    if ('unavailable' in out) return c.json(propertyUnavailableBody(out.unavailable), 409)
    if ('many' in out && out.many) {
      // Varias activas con ese número o nombre: la IA pregunta cuál (o las compara).
      const { many, showPrices: prices } = out
      const matches = many.matches.map((m) => ({
        ...m,
        price: prices ? num(m.price) : null,
        rent_price: prices ? num(m.rent_price) : null,
        total_area: num(m.total_area),
      }))
      return c.json(ok({ property: null, matches, total: many.total }))
    }
    const { p, usable, loc, showPrices } = out
    // solo lo elegido para el asistente (o la portada y el enlace, sin selección).
    const media = botMediaFields(assistantSendable(p, usable), abs)
    const base = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/p/${out.slug}`
    return c.json(
      ok({
        property: {
          id: p.id,
          property_code: p.code,
          title: p.title,
          description: p.description,
          property_type: p.propertyType,
          operation_type: p.operationType,
          status: p.status,
          price: showPrices ? num(p.price) : null,
          rent_price: showPrices ? num(p.rentPrice) : null,
          admin_fee: showPrices ? num(p.adminFee) : null,
          currency: p.currency,
          show_prices: showPrices,
          city: p.city,
          zone: p.zone,
          location_label: approximateLabel(p.zone, p.city),
          address: loc ? shareableAddress(loc) : null,
          location_precision: loc?.precision ?? 'approximate',
          bedrooms: roomCount(p.propertyType, p.bedrooms),
          bathrooms: roomCount(p.propertyType, num(p.bathrooms)),
          parking_spots: p.parkingSpots,
          storage_rooms: p.storageRooms,
          total_area: num(p.totalArea),
          built_area: num(p.builtArea),
          year_built: p.yearBuilt,
          stratum: p.stratum,
          amenities: p.amenities,
          ...media,
          photos_count: media.images.length,
          videos_count: media.videos.length,
          url: `${base}/propiedades/${p.id}`,
        },
      }),
    )
  })

  r.post('/get-tenant-info', async (c) => {
    const body = parse(s.tenantOnlySchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const out = await run(body.tenant_id, async (tx) => {
      const info = await tenantInfo(tx, body.tenant_id)
      const [t] = await tx
        .select({ publicSettings: tenants.publicSettings })
        .from(tenants)
        .where(eq(tenants.id, body.tenant_id))
      return info ? { info, pub: parseSettings(t?.publicSettings) } : null
    })
    if (!out) throw errors.notFound('Inmobiliaria')
    const { info, pub } = out
    const hours = info.settings.working_hours
    return c.json(
      ok({
        name: info.name,
        headline: pub.headline,
        description: pub.description,
        city: pub.city,
        address: pub.address,
        working_hours: { start: hours.start, end: hours.end, days: hours.days },
        timezone: info.settings.timezone,
        contact: {
          whatsapp: pub.whatsapp_contact,
          phone: pub.contact_phone,
          email: pub.contact_email,
        },
        social: {
          instagram: pub.social.instagram ?? null,
          facebook: pub.social.facebook ?? null,
          website: pub.social.website ?? null,
        },
        catalog_url: pub.catalog_enabled
          ? `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/p/${info.slug}`
          : null,
        show_prices: pub.show_prices,
      }),
    )
  })

  r.post('/pause-conversation', async (c) => {
    const body = parse(s.pauseConversationSchema, await jsonBody(c))
    // «spam» = marcar spam (misma validación que `marcar_spam`: nunca a un cliente real).
    if (body.reason === 'spam') {
      return markSpamFromAgent(c, ctx, {
        tenant_id: body.tenant_id,
        category: 'other',
        detail: body.detail,
      })
    }
    assertTenant(c.var.bot, body.tenant_id)
    const turn = requireTurn(c.var.bot)
    const result = await run(turn.tenantId, async (tx) => {
      const [conv] = await tx
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, turn.conversationId),
            eq(conversations.tenantId, turn.tenantId),
            eq(conversations.leadId, turn.leadId),
            or(eq(conversations.status, 'active'), eq(conversations.status, 'escalated')),
          ),
        )
      const [lead] = await tx
        .select({ id: leads.id, name: leads.name })
        .from(leads)
        .where(and(eq(leads.id, turn.leadId), eq(leads.tenantId, turn.tenantId)))
      if (!conv || !lead) return null
      // nunca en el primer turno (quien escribe por primera vez es un cliente real).
      if (turn.mode !== 'test' && (await isFirstTurn(tx, turn.tenantId, conv.id)))
        return { firstTurn: true as const }
      const out = await pauseForAbuse(tx, {
        tenantId: turn.tenantId,
        conv,
        lead,
        reason: 'agent_pause',
        detail: `${s.AGENT_PAUSE_MOTIVES[body.reason]}: ${body.detail}`,
        source: 'agent',
        now: now(),
        // La pausa que decide el asistente nunca se reanuda sola: la revisa una persona.
        cooldownMinutes: 0,
      })
      return { conversationId: conv.id, alreadyPaused: out.alreadyPaused, escalated: out.escalated }
    })
    if (!result) throw errors.notFound('Conversación')
    if ('firstTurn' in result) {
      await logStep(deps, {
        tenantId: turn.tenantId,
        phone: turn.phone,
        leadId: turn.leadId,
        step: 'spam_check',
        status: 'skipped',
        details: { reason: 'pause_refused', refusal: 'first_turn', kind: `agent:${body.reason}` },
      })
      throw errors.conflict(PAUSE_FIRST_TURN_TEXT, { reason: 'first_turn' })
    }
    // El chat de prueba no deja rastro (todo lo de arriba se deshizo en test-mode.ts).
    if (turn.mode !== 'test')
      await logStep(deps, {
        tenantId: turn.tenantId,
        phone: turn.phone,
        leadId: turn.leadId,
        step: 'spam_check',
        status: 'blocked',
        details: {
          reason: 'abuse',
          pause_reason: 'agent_pause',
          kind: `agent:${body.reason}`,
          detail: body.detail,
          escalated: result.escalated,
          source: 'agent',
        },
      })
    return c.json(
      ok({
        paused: true,
        already_paused: result.alreadyPaused,
        conversation_id: result.conversationId,
      }),
    )
  })
}
