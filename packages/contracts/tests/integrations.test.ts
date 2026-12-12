import { describe, expect, it } from 'vitest'
import {
  integrationSchemas,
  isPublicSmtpHostShape,
  SMTP_HOST_MESSAGE,
  SMTP_PORT_MESSAGE,
} from '../src/index'

/*
 * SMTP del tenant (SEC-18): el contrato aplica la misma regla de forma que la API
 * (`modules/integrations/smtp-guard.ts`, que además resuelve el DNS) para que el panel avise
 * antes de guardar. Antes de este cambio el contrato aceptaba cualquier host y puertos 1–65535.
 */
const smtp = integrationSchemas.email.config
const base = { host: 'smtp.correo.co', from: 'Inmobiliaria <hola@correo.co>' }

describe('contrato SMTP del tenant', () => {
  it('solo puertos de envío de correo (25, 465, 587, 2525); 587 por defecto', () => {
    for (const port of [25, 465, 587, 2525])
      expect(smtp.safeParse({ ...base, port }).success).toBe(true)
    expect(smtp.parse(base)).toMatchObject({ port: 587 })
    for (const port of [5432, 4200, 6379, 80, 22, 1025, 0, 65535, 587.5]) {
      const r = smtp.safeParse({ ...base, port })
      expect(r.success, String(port)).toBe(false)
      expect(r.error?.issues[0]?.message, String(port)).toBe(SMTP_PORT_MESSAGE)
    }
  })

  it('host público: rechaza IPs privadas, loopback, nombres internos y formas con puerto/usuario', () => {
    for (const host of [
      '127.0.0.1',
      '10.0.0.5',
      '172.18.0.4',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '[::1]',
      '::',
      '::ffff:127.0.0.1',
      'fd00::1',
      'fe80::1',
      'localhost',
      'db',
      'inmobiliaria-api',
      'ai.internal',
      'mail.local',
      'smtp.empresa.lan',
      'user@smtp.correo.co',
      'smtp.correo.co:5432',
      'smtp://smtp.correo.co',
      'smtp correo.co',
      '-smtp.correo.co',
    ]) {
      expect(isPublicSmtpHostShape(host), host).toBe(false)
      const r = smtp.safeParse({ ...base, host })
      expect(
        r.error?.issues.map((i) => i.message),
        host,
      ).toEqual([SMTP_HOST_MESSAGE])
    }
  })

  it('acepta dominios e IPs públicas, y "vacío" solo dice que es obligatorio', () => {
    for (const host of [
      'smtp.gmail.com',
      'SMTP.Office365.com',
      'mail.inmobiliaria.com.co.',
      '93.184.215.14',
      '2606:4700::1111',
    ]) {
      expect(isPublicSmtpHostShape(host), host).toBe(true)
    }
    const empty = smtp.safeParse({ ...base, host: '  ' })
    expect(empty.error?.issues.map((i) => i.message)).toEqual(['Servidor SMTP requerido'])
  })
})

describe('configuración de la sincronización con Wasi y Notion', () => {
  const wasi = integrationSchemas.wasi.config
  const base = { id_company: '77', defaults: { id_country: 1 } }

  it('Wasi acepta ciudades, tipos propios y el interruptor; los ids deben ser positivos', () => {
    const ok = wasi.safeParse({
      ...base,
      sync_enabled: true,
      default_city: 'Medellín',
      property_types: { warehouse: 23 },
      cities: { Bello: { id_region: 2, id_city: 9 } },
    })
    expect(ok.success).toBe(true)
    const zero = wasi.safeParse({ ...base, cities: { Bello: { id_region: 0, id_city: 9 } } })
    expect(zero.success).toBe(false)
    expect(wasi.safeParse({ ...base, property_types: { castillo: 3 } }).success).toBe(false)
  })

  it('Notion admite la sincronización automática', () => {
    const r = integrationSchemas.notion.config.safeParse({
      database_id: 'db-propiedades-01',
      owners_database_id: 'db-propietarios-01',
      sync_enabled: true,
    })
    expect(r.success && r.data.sync_enabled).toBe(true)
  })
})
