import type { partnerRequestInputSchema } from '@inmobiliaria/contracts'
import { and, eq, gt, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { enforceCaptcha } from '../../auth/captcha'
import type { AppDeps } from '../../context'
import { partnerRequests } from '../../db/schema'
import { auditSystem } from '../../lib/audit'
import { recordConsent } from '../consents/record'

/*
 * "Publica tus inmuebles con nosotros": solicitud de una inmobiliaria. NO es un
 * registro (sin contraseña ni cuenta): se guarda en `partner_requests` (tabla de plataforma,
 * solo app_admin) para que la plataforma la revise, acuerde el servicio y cree la cuenta a mano.
 * Siempre la misma respuesta (bot, repetida o nueva) y aviso por correo opcional en segundo
 * plano (`PLATFORM_CONTACT_EMAIL`; un correo fallido nunca rompe la solicitud).
 */

type Input = z.output<typeof partnerRequestInputSchema>
type Deps = Pick<AppDeps, 'data' | 'env' | 'email' | 'logger' | 'rateLimiter'>

const RANGE_LABELS: Record<Input['propertyRange'], string> = {
  '1-20': 'hasta 20',
  '21-100': 'entre 21 y 100',
  '101-500': 'entre 101 y 500',
  '500+': 'más de 500',
}

/** Una solicitud por correo cada 24 h: las repetidas no crean filas (misma respuesta). */
const DEDUP_HOURS = 24

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export async function createPartnerRequest(
  deps: Deps,
  input: Input,
  meta: { ip: string | null; userAgent: string | null },
): Promise<void> {
  const log = deps.logger.child({ module: 'partner-requests' })
  // Campo trampa con contenido = bot: misma respuesta, nada se guarda.
  if (input.website?.trim()) {
    log.warn({ ip: meta.ip }, 'solicitud descartada: campo trampa con contenido')
    return
  }
  // reto anti-bots obligatorio en producción (falla cerrado, mismo error por cualquier
  // causa). Va en el servidor: llamar al endpoint sin la web no lo evita.
  await enforceCaptcha(deps, { token: input.captchaToken, ip: meta.ip, action: 'partner-request' })

  const created = await deps.data.withSystem(async (tx) => {
    const [recent] = await tx
      .select({ id: partnerRequests.id })
      .from(partnerRequests)
      .where(
        and(
          eq(partnerRequests.email, input.email),
          gt(partnerRequests.createdAt, sql`now() - make_interval(hours => ${DEDUP_HOURS})`),
        ),
      )
      .limit(1)
    if (recent) return null
    const [row] = await tx
      .insert(partnerRequests)
      .values({
        companyName: input.companyName,
        nit: input.nit ?? null,
        contactName: input.contactName,
        contactRole: input.contactRole ?? null,
        email: input.email,
        phone: input.phone,
        cities: input.cities,
        propertyRange: input.propertyRange,
        siteOrSocial: input.siteOrSocial ?? null,
        message: input.message ?? null,
        consentAt: new Date(),
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      })
      .returning({ id: partnerRequests.id })
    if (!row) return null
    // evidencia ante la plataforma (sin inmobiliaria: solo la ve app_admin).
    await recordConsent(tx, {
      tenantId: null,
      subjectType: 'partner_request',
      subjectId: row.id,
      purpose: 'partner_request',
      channel: 'web',
      ip: meta.ip,
      userAgent: meta.userAgent,
    })
    await auditSystem(tx, {
      tenantId: null,
      action: 'partner_request.created',
      entity: 'partner_request',
      entityId: row.id,
      ip: meta.ip,
      diff: { propertyRange: input.propertyRange, consent: true },
    })
    return row.id
  })
  if (!created) return

  const to = deps.env.PLATFORM_CONTACT_EMAIL
  if (!to || !deps.email.configured) return
  const lines: [string, string | undefined][] = [
    ['Inmobiliaria', input.companyName],
    ['NIT', input.nit],
    [
      'Contacto',
      input.contactRole ? `${input.contactName} (${input.contactRole})` : input.contactName,
    ],
    ['Correo', input.email],
    ['Celular / WhatsApp', input.phone],
    ['Ciudades', input.cities],
    ['Inmuebles', RANGE_LABELS[input.propertyRange]],
    ['Sitio web o redes', input.siteOrSocial],
    ['Mensaje', input.message],
  ]
  const filled = lines.filter((l): l is [string, string] => Boolean(l[1]))
  // En segundo plano: la respuesta no espera al SMTP (ni revela si el correo salió).
  void deps.email
    .send({
      to,
      subject: `Nueva solicitud para publicar: ${input.companyName}`,
      text: `${filled.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nSolicitud ${created}. Autorizó el tratamiento de datos (Ley 1581 de 2012).`,
      html: `<h2>Nueva solicitud para publicar en el portal</h2><table>${filled
        .map(
          ([k, v]) =>
            `<tr><th align="left" style="padding:4px 12px 4px 0">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`,
        )
        .join(
          '',
        )}</table><p>Solicitud ${created}. Autorizó el tratamiento de datos (Ley 1581 de 2012).</p>`,
    })
    .then((r) => {
      if (!r.sent) log.warn({ id: created, reason: r.reason }, 'aviso de solicitud no enviado')
    })
}
