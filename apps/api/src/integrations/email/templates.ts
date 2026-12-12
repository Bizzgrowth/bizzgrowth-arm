/**
 * Plantillas de correo en español (HTML + texto plano). Todo dato variable se escapa.
 * Diseño sobrio compatible con clientes de correo (tablas + estilos en línea), con la marca
 * Bizzgrowth ARM (azul #1c3259, verde #4a866e, pizarra #3f3f5a; ver
 * docs/diseno/MARCA.md). La cabecera es texto (no imagen): los clientes de correo bloquean
 * imágenes por defecto y aún no hay dominio propio para servirlas con URL absoluta.
 */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

interface Layout {
  title: string
  intro: string[]
  cta: { label: string; href: string }
  outro: string[]
}

function render({ title, intro, cta, outro }: Layout): { html: string; text: string } {
  const p = (t: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937">${escapeHtml(t)}</p>`
  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:32px">
<tr><td>
<p style="margin:0 0 24px;padding-bottom:12px;border-bottom:2px solid #4a866e;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:700;letter-spacing:.02em;color:#1c3259">Bizzgrowth <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;font-weight:600;letter-spacing:.32em;text-transform:uppercase;color:#3f3f5a">ARM</span></p>
<h1 style="margin:0 0 20px;font-size:22px;line-height:1.3;color:#111827">${escapeHtml(title)}</h1>
${intro.map(p).join('\n')}
<p style="margin:24px 0"><a href="${escapeHtml(cta.href)}" style="display:inline-block;background:#1c3259;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 24px;border-radius:8px">${escapeHtml(cta.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#6b7280">Si el botón no funciona, copia y pega este enlace en tu navegador:<br><a href="${escapeHtml(cta.href)}" style="color:#1c3259;word-break:break-all">${escapeHtml(cta.href)}</a></p>
${outro.map(p).join('\n')}
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:#9ca3af">Este es un mensaje automático; no respondas a este correo.</p>
</td></tr></table>
</body></html>`
  const text = [title, '', ...intro, '', `${cta.label}: ${cta.href}`, '', ...outro].join('\n')
  return { html, text }
}

export function invitationEmail(input: {
  tenantName: string
  inviterName: string
  inviteeName: string
  roleLabel: string
  link: string
  expiresDays: number
}): { subject: string; html: string; text: string } {
  const { html, text } = render({
    title: `Te invitaron a ${input.tenantName}`,
    intro: [
      `Hola, ${input.inviteeName}.`,
      `${input.inviterName} te invitó a unirte al equipo de ${input.tenantName} en Bizzgrowth ARM con el rol de ${input.roleLabel}.`,
      'Para activar tu cuenta, crea tu contraseña con el siguiente botón.',
    ],
    cta: { label: 'Crear mi contraseña', href: input.link },
    outro: [
      `El enlace es personal, sirve una sola vez y vence en ${input.expiresDays} días.`,
      'Si no esperabas esta invitación, puedes ignorar este correo.',
    ],
  })
  return { subject: `Invitación a ${input.tenantName} en Bizzgrowth ARM`, html, text }
}

/**
 * SEC-35: invitaron a un equipo un correo que ya tiene cuenta en otra inmobiliaria. Al que
 * invita se le responde igual que a una invitación nueva; el aviso solo llega al dueño del correo.
 */
export function inviteExistingAccountEmail(input: {
  name: string
  tenantName: string
  loginUrl: string
}): { subject: string; html: string; text: string } {
  const { html, text } = render({
    title: 'Intentaron invitarte con un correo que ya tiene cuenta',
    intro: [
      `Hola, ${input.name}.`,
      `${input.tenantName} intentó invitar este correo a su equipo en Bizzgrowth ARM, pero ya tienes una cuenta y cada correo pertenece a una sola inmobiliaria.`,
      'No se cambió nada en tu cuenta. Si quieres unirte a ese equipo, pídeles que te inviten con otro correo.',
    ],
    cta: { label: 'Iniciar sesión', href: input.loginUrl },
    outro: ['Si no conoces a esa inmobiliaria, puedes ignorar este correo.'],
  })
  return { subject: 'Intento de invitación con tu correo en Bizzgrowth ARM', html, text }
}

export function resetPasswordEmail(input: { name: string; link: string; expiresMinutes: number }): {
  subject: string
  html: string
  text: string
} {
  const { html, text } = render({
    title: 'Restablece tu contraseña',
    intro: [
      `Hola, ${input.name}.`,
      'Recibimos una solicitud para restablecer la contraseña de tu cuenta en Bizzgrowth ARM.',
    ],
    cta: { label: 'Crear una nueva contraseña', href: input.link },
    outro: [
      `El enlace sirve una sola vez y vence en ${input.expiresMinutes} minutos.`,
      'Si no fuiste tú, ignora este correo: tu contraseña actual sigue funcionando.',
    ],
  })
  return { subject: 'Restablece tu contraseña de Bizzgrowth ARM', html, text }
}

/** Diseño común (para las plantillas de seguridad de `src/auth/emails.ts`). */
export { render as renderEmailLayout }
