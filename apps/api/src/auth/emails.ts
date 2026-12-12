import { renderEmailLayout } from '../integrations/email/templates'

/**
 * Correos de seguridad de la cuenta (ASVS 6.3.7 / 6.4.x: avisar de cambios y accesos).
 * Nunca incluyen contraseñas, códigos ni tokens de sesión.
 */
type Mail = { subject: string; html: string; text: string }

const when = (date: Date, timezone: string) =>
  new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(date)

export function verifyEmailMail(input: { name: string; link: string; expiresHours: number }): Mail {
  const { html, text } = renderEmailLayout({
    title: 'Confirma tu correo',
    intro: [
      `Hola, ${input.name}.`,
      'Para activar tu cuenta de Bizzgrowth ARM confirma que este correo es tuyo.',
    ],
    cta: { label: 'Confirmar mi correo', href: input.link },
    outro: [
      `El enlace vence en ${input.expiresHours} horas.`,
      'Si no creaste una cuenta, ignora este correo: no se activará nada.',
    ],
  })
  return { subject: 'Confirma tu correo en Bizzgrowth ARM', html, text }
}

export function newSignInMail(input: {
  name: string
  device: string
  ip: string | null
  at: Date
  timezone: string
  securityUrl: string
}): Mail {
  const { html, text } = renderEmailLayout({
    title: 'Nuevo inicio de sesión en tu cuenta',
    intro: [
      `Hola, ${input.name}.`,
      `Se inició sesión en tu cuenta desde un dispositivo nuevo: ${input.device}${input.ip ? ` (IP ${input.ip})` : ''}, el ${when(input.at, input.timezone)}.`,
      'Si fuiste tú, no tienes que hacer nada.',
      'Si no reconoces este acceso, cambia tu contraseña de inmediato y cierra las demás sesiones desde Seguridad.',
    ],
    cta: { label: 'Revisar la seguridad de mi cuenta', href: input.securityUrl },
    outro: ['Puedes desactivar estos avisos en Configuración › Mi cuenta › Seguridad.'],
  })
  return { subject: 'Nuevo inicio de sesión en Bizzgrowth ARM', html, text }
}

export function accountLockedMail(input: {
  name: string
  minutes: number
  forgotUrl: string
}): Mail {
  const { html, text } = renderEmailLayout({
    title: 'Bloqueamos temporalmente el acceso a tu cuenta',
    intro: [
      `Hola, ${input.name}.`,
      `Detectamos varios intentos fallidos de inicio de sesión. Por seguridad, el acceso queda en pausa durante ${input.minutes} minuto${input.minutes === 1 ? '' : 's'}.`,
      'Si fuiste tú, espera ese tiempo o restablece tu contraseña: el bloqueo se levanta al crearla.',
      'Si no fuiste tú, te recomendamos restablecerla y activar la verificación en dos pasos.',
    ],
    cta: { label: 'Restablecer mi contraseña', href: input.forgotUrl },
    outro: ['Nadie de Bizzgrowth ARM te pedirá nunca tu contraseña ni tus códigos.'],
  })
  return { subject: 'Intentos fallidos de inicio de sesión en Bizzgrowth ARM', html, text }
}

export function passwordChangedMail(input: {
  name: string
  at: Date
  timezone: string
  ip: string | null
  reset: boolean
  forgotUrl: string
}): Mail {
  const { html, text } = renderEmailLayout({
    title: input.reset ? 'Tu contraseña fue restablecida' : 'Tu contraseña fue cambiada',
    intro: [
      `Hola, ${input.name}.`,
      `La contraseña de tu cuenta de Bizzgrowth ARM se ${input.reset ? 'restableció' : 'cambió'} el ${when(input.at, input.timezone)}${input.ip ? ` desde la IP ${input.ip}` : ''}.`,
      input.reset
        ? 'Por seguridad, cerramos todas tus sesiones abiertas.'
        : 'Si elegiste cerrar las demás sesiones, ya no están activas.',
      'Si no fuiste tú, restablece tu contraseña de inmediato con el botón.',
    ],
    cta: { label: 'No fui yo: restablecer contraseña', href: input.forgotUrl },
    outro: ['Si fuiste tú, puedes ignorar este correo.'],
  })
  return { subject: 'Cambio de contraseña en Bizzgrowth ARM', html, text }
}

export function twoFactorChangedMail(input: {
  name: string
  enabled: boolean
  at: Date
  timezone: string
  securityUrl: string
}): Mail {
  const { html, text } = renderEmailLayout({
    title: input.enabled
      ? 'Activaste la verificación en dos pasos'
      : 'Desactivaste la verificación en dos pasos',
    intro: [
      `Hola, ${input.name}.`,
      input.enabled
        ? `La verificación en dos pasos quedó activa el ${when(input.at, input.timezone)}. Guarda tus códigos de recuperación en un lugar seguro.`
        : `La verificación en dos pasos se desactivó el ${when(input.at, input.timezone)}. Tu cuenta ahora solo depende de la contraseña.`,
      'Si no fuiste tú, cambia tu contraseña y revisa tus sesiones de inmediato.',
    ],
    cta: { label: 'Revisar la seguridad de mi cuenta', href: input.securityUrl },
    outro: [],
  })
  return { subject: 'Verificación en dos pasos en Bizzgrowth ARM', html, text }
}

/** la contraseña fue correcta pero fallaron varios códigos de verificación seguidos. */
export function twoFactorLockedMail(input: {
  name: string
  ip: string | null
  at: Date
  timezone: string
  forgotUrl: string
}): Mail {
  const { html, text } = renderEmailLayout({
    title: 'Intentos fallidos de verificación en dos pasos',
    intro: [
      `Hola, ${input.name}.`,
      `El ${when(input.at, input.timezone)}${input.ip ? ` desde la IP ${input.ip}` : ''} alguien escribió bien la contraseña de tu cuenta, pero falló varias veces el código de verificación. Por seguridad, pausamos los intentos por un tiempo.`,
      'Si fuiste tú, espera unos minutos y vuelve a iniciar sesión con el código de tu app de autenticación.',
      'Si no fuiste tú, alguien conoce tu contraseña: cámbiala de inmediato con el botón.',
    ],
    cta: { label: 'Cambiar mi contraseña', href: input.forgotUrl },
    outro: ['Nadie de Bizzgrowth ARM te pedirá nunca tu contraseña ni tus códigos.'],
  })
  return { subject: 'Intentos fallidos de verificación en Bizzgrowth ARM', html, text }
}

export function existingAccountMail(input: {
  name: string
  loginUrl: string
  forgotUrl: string
}): Mail {
  const { html, text } = renderEmailLayout({
    title: 'Ya tienes una cuenta en Bizzgrowth ARM',
    intro: [
      `Hola, ${input.name}.`,
      'Alguien intentó registrar una inmobiliaria nueva con este correo, pero ya tienes una cuenta.',
      `Si fuiste tú, inicia sesión en ${input.loginUrl}. Si no recuerdas tu contraseña, restablécela con el botón.`,
    ],
    cta: { label: 'Restablecer mi contraseña', href: input.forgotUrl },
    outro: ['Si no fuiste tú, puedes ignorar este correo: no se creó nada.'],
  })
  return { subject: 'Intento de registro con tu correo en Bizzgrowth ARM', html, text }
}
