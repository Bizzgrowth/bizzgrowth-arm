import nodemailer from 'nodemailer'
import type { Env } from '../../config/env'
import type { Logger } from '../../lib/logger'

/**
 * Correo saliente por SMTP (nodemailer). Dev: Mailpit (`smtp://mailpit:1025`, UI en
 * http://127.0.0.1:8026). Si SMTP_HOST no está definido el servicio queda "no configurado":
 * `send()` registra un aviso y devuelve `{ sent: false, reason: 'no configurado' }`.
 * NUNCA lanza: un correo fallido no debe romper el flujo que lo origina (registro, invitación…).
 */
export interface EmailMessage {
  to: string
  subject: string
  html: string
  text: string
}

export type EmailResult =
  | { sent: true; messageId: string }
  | { sent: false; reason: 'no configurado' | 'error'; error?: string }

export interface EmailService {
  readonly configured: boolean
  send(message: EmailMessage): Promise<EmailResult>
}

/** Transporte mínimo (subconjunto de nodemailer) para poder inyectar uno falso en pruebas. */
export interface EmailTransport {
  sendMail(mail: {
    from: string
    to: string
    subject: string
    html: string
    text: string
  }): Promise<{ messageId: string }>
}

export interface EmailOptions {
  from: string
  transport: EmailTransport | null
  logger: Logger
}

export function createEmailService({ from, transport, logger }: EmailOptions): EmailService {
  const log = logger.child({ module: 'email' })
  return {
    configured: transport !== null,
    async send(message) {
      if (!transport) {
        log.warn({ subject: message.subject }, 'correo no enviado: SMTP no configurado')
        return { sent: false, reason: 'no configurado' }
      }
      try {
        const info = await transport.sendMail({ from, ...message })
        log.info({ messageId: info.messageId, subject: message.subject }, 'correo enviado')
        return { sent: true, messageId: info.messageId }
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        log.error({ error, subject: message.subject }, 'fallo al enviar correo')
        return { sent: false, reason: 'error', error }
      }
    },
  }
}

/** Transporte SMTP desde el entorno, o null si SMTP_HOST no está definido. */
export function smtpTransportFromEnv(env: Env): EmailTransport | null {
  if (!env.SMTP_HOST) return null
  const port = env.SMTP_PORT ?? 587
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: env.SMTP_SECURE ?? port === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
}

export function defaultFrom(env: Env): string {
  return env.SMTP_FROM ?? 'Bizzgrowth ARM <no-responder@arm.local>'
}

/** Transporte en memoria para pruebas: guarda los correos "enviados". */
export function createMemoryTransport() {
  const outbox: { from: string; to: string; subject: string; html: string; text: string }[] = []
  const transport: EmailTransport = {
    async sendMail(mail) {
      outbox.push(mail)
      return { messageId: `<memoria-${outbox.length}@test>` }
    },
  }
  return { transport, outbox }
}
