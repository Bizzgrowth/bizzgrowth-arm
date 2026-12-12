import { isIP } from 'node:net'
import {
  isAllowedSmtpPort,
  SMTP_ALLOWED_PORTS,
  SMTP_HOST_MESSAGE,
  SMTP_PORT_MESSAGE,
} from '@inmobiliaria/contracts'
import nodemailer from 'nodemailer'
import type SMTPTransport from 'nodemailer/lib/smtp-transport'
import {
  assertWebhookUrlShape,
  resolveSafeTarget,
  type TargetPolicy,
  UnsafeWebhookTargetError,
} from '../webhooks-out/ssrf'

/*
 * SMTP configurable por el tenant. Un admin de su
 * propia inmobiliaria escribe `host` y `port`: sin control, "Probar conexión" servía para
 * escanear la red interna (db:5432, ai:4200, metadatos de la nube…) distinguiendo puertos
 * abiertos y cerrados por el error o el tiempo. Se reutiliza la protección SSRF de los webhooks
 * salientes (`webhooks-out/ssrf.ts`):
 *  - Solo los puertos de envío de correo: 25, 465, 587 y 2525.
 *  - Host: dominio público (sin `localhost`, nombres sin punto ni sufijos internos) o IP pública.
 *  - Al guardar y en CADA prueba se resuelve el DNS y TODAS las direcciones deben ser públicas;
 *    la conexión va a la IP ya validada (sin DNS rebinding) con el nombre original para TLS.
 *  - El error que ve el usuario es genérico (no revela si el puerto está abierto).
 */

// Puertos y mensajes: los mismos que el contrato (`contracts/integrations.ts`) y el panel.
export { SMTP_ALLOWED_PORTS }

export class UnsafeSmtpTargetError extends Error {
  constructor(
    message: string,
    readonly field: 'host' | 'port',
  ) {
    super(message)
    this.name = 'UnsafeSmtpTargetError'
  }
}

const HOST_MSG = SMTP_HOST_MESSAGE

/** Valida la forma (sin DNS). Devuelve el host normalizado. */
export function assertSmtpShape(rawHost: string, port: number, policy: TargetPolicy): string {
  if (!isAllowedSmtpPort(port)) throw new UnsafeSmtpTargetError(SMTP_PORT_MESSAGE, 'port')
  const host = rawHost
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  const family = isIP(host)
  if (!host || (family === 0 && !/^[a-z0-9.-]+$/.test(host))) {
    throw new UnsafeSmtpTargetError(HOST_MSG, 'host')
  }
  try {
    assertWebhookUrlShape(`https://${family === 6 ? `[${host}]` : host}/`, policy)
  } catch (err) {
    if (err instanceof UnsafeWebhookTargetError) throw new UnsafeSmtpTargetError(HOST_MSG, 'host')
    throw err
  }
  return host
}

export interface SmtpTarget {
  /** Dirección IP validada a la que se conecta. */
  address: string
  /** Nombre original (SNI y verificación del certificado). */
  servername: string
}

/** Forma + DNS: todas las direcciones del host deben ser públicas. */
export async function resolveSmtpTarget(
  rawHost: string,
  port: number,
  policy: TargetPolicy,
): Promise<SmtpTarget> {
  const host = assertSmtpShape(rawHost, port, policy)
  try {
    const [first] = await resolveSafeTarget(host, policy)
    if (!first) throw new UnsafeSmtpTargetError(HOST_MSG, 'host')
    return { address: first.address, servername: host }
  } catch (err) {
    if (err instanceof UnsafeWebhookTargetError) throw new UnsafeSmtpTargetError(HOST_MSG, 'host')
    throw err
  }
}

/** Transporte SMTP (inyectable en pruebas con `smtpNet.createTransport = …`). */
export const smtpNet = {
  createTransport: (options: SMTPTransport.Options) => nodemailer.createTransport(options),
}
