import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { tenants, users } from '../../db/schema'
import { renderEmailLayout } from '../../integrations/email/templates'

/*
 * Avisos por correo a los ADMINISTRADORES activos de un tenant (uso del plan, webhooks
 * desactivados…). Lo llaman los manejadores del outbox (fuera de la transacción del cambio).
 * Nunca lanza por un correo fallido (el servicio de correo no lanza); sin SMTP solo registra.
 */

export type AdminNoticeDeps = Pick<AppDeps, 'data' | 'email' | 'env' | 'logger'>

export interface AdminNotice {
  subject: string
  title: string
  intro: string[]
  cta: { label: string; path: string }
  outro?: string[]
}

export async function emailTenantAdmins(
  deps: AdminNoticeDeps,
  tenantId: string,
  build: (tenantName: string) => AdminNotice,
): Promise<number> {
  const { admins, tenantName } = await deps.data.withSystem(async (tx) => {
    const [t] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
    const rows = await tx
      .select({ email: users.email, name: users.fullName })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, 'admin'), eq(users.isActive, true)))
    return { admins: rows, tenantName: t?.name ?? 'tu inmobiliaria' }
  })
  if (admins.length === 0) return 0
  const notice = build(tenantName)
  const href = `${deps.env.PUBLIC_APP_URL.replace(/\/$/, '')}${notice.cta.path}`
  const { html, text } = renderEmailLayout({
    title: notice.title,
    intro: notice.intro,
    cta: { label: notice.cta.label, href },
    outro: notice.outro ?? [],
  })
  let sent = 0
  for (const a of admins) {
    const res = await deps.email.send({ to: a.email, subject: notice.subject, html, text })
    if (res.sent) sent++
  }
  deps.logger.info({ tenantId, recipients: admins.length, sent }, 'aviso a administradores')
  return sent
}
