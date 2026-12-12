import { describe, expect, it } from 'vitest'
import { consentVersionSchema, partnerRequestInputSchema } from '../src'
import {
  CONSENT_PURPOSES,
  CONSENT_TEXTS,
  LEGAL_COMPANY,
  LEGAL_COMPANY_ENV,
  LEGAL_COMPANY_FIELDS,
  LEGAL_CONFIG_EMPTY,
  LEGAL_DOCUMENTS,
  legalCompanyMissing,
  legalCompanyText,
  legalDateText,
  messagingNoticeText,
  parseLegalConfig,
} from '../src/legal'

// La huella SHA-256 fija por versión se prueba en la API (tests/modules/consents/record.test.ts).

describe('textos de autorización', () => {
  it('cada finalidad tiene texto, versión única y documento existente', () => {
    const versions = CONSENT_PURPOSES.map((p) => CONSENT_TEXTS[p].version)
    expect(new Set(versions).size).toBe(versions.length)
    for (const p of CONSENT_PURPOSES) {
      expect(CONSENT_TEXTS[p].text.length).toBeGreaterThan(100)
      expect(LEGAL_DOCUMENTS[CONSENT_TEXTS[p].document]).toBeDefined()
    }
  })

  it('los textos históricos del portal se conservan (prueba de autorizaciones dadas)', () => {
    for (const p of ['portal_interest', 'portal_visit'] as const) {
      const t = CONSENT_TEXTS[p].text
      expect(t).toMatch(/inmobiliaria que publica este inmueble/)
      expect(t).toMatch(/asistente automático/)
      expect(t).toMatch(/conocer, actualizar, rectificar y suprimir/)
      expect(t).toMatch(/revocar/)
    }
  })

  it('el contacto sin inmueble nombra al operador como responsable, la IA y los derechos', () => {
    const t = CONSENT_TEXTS.portal_contact.text
    expect(CONSENT_TEXTS.portal_contact.version).toBe('portal-contacto-general/2')
    expect(t).toMatch(/^Autorizo al operador de la plataforma, como responsable/)
    expect(t).not.toMatch(/este inmueble/)
    expect(t).toMatch(/asistente automático/)
    expect(t).toMatch(/conocer, actualizar, rectificar y suprimir/)
    expect(t).toMatch(/revocar/)
  })

  it('aviso del asistente con el nombre de la inmobiliaria y el enlace', () => {
    const t = messagingNoticeText('Andina Propiedades', 'https://x.co/aviso-de-privacidad')
    expect(t).toContain('asistente virtual de Andina Propiedades')
    expect(t).toContain('autorizas el uso de tus datos')
    expect(t).toContain('https://x.co/aviso-de-privacidad')
    expect(t).not.toMatch(/\{(inmobiliaria|enlace)\}/)
  })

  it('la versión enviada por un formulario debe ser conocida', () => {
    expect(consentVersionSchema.safeParse('portal-contacto/1').success).toBe(true)
    expect(consentVersionSchema.safeParse('portal-contacto/99').success).toBe(false)
    const shape = partnerRequestInputSchema.shape.consentVersion
    expect(shape.safeParse(CONSENT_TEXTS.partner_request.version).success).toBe(true)
    expect(shape.safeParse('otra').success).toBe(false)
  })
})

describe('datos del operador (POR COMPLETAR)', () => {
  it('sin configuración no hay ningún dato: ninguna empresa viene en el código', () => {
    expect(legalCompanyMissing()).toEqual([...LEGAL_COMPANY_FIELDS])
    for (const f of LEGAL_COMPANY_FIELDS) expect(LEGAL_COMPANY[f]).toBeNull()
  })

  it('nunca se inventan: lo que falta sale con marcador visible', () => {
    for (const f of LEGAL_COMPANY_FIELDS) {
      expect(legalCompanyText(f)).toMatch(/^\[Por completar: .+\]$/)
    }
  })

  it('cada campo tiene su variable de entorno y su etiqueta', () => {
    const envs = LEGAL_COMPANY_FIELDS.map((f) => LEGAL_COMPANY_ENV[f])
    expect(new Set(envs).size).toBe(LEGAL_COMPANY_FIELDS.length)
    for (const e of envs) expect(e).toMatch(/^LEGAL_[A-Z_]+$/)
  })

  it('la configuración que llega de la API se lee con tolerancia', () => {
    expect(parseLegalConfig(null)).toEqual(LEGAL_CONFIG_EMPTY)
    expect(parseLegalConfig({ company: { razonSocial: 'Operador S.A.S.', telefono: 5 } })).toEqual({
      company: { ...LEGAL_COMPANY, razonSocial: 'Operador S.A.S.' },
      reviewed: false,
    })
    expect(parseLegalConfig({ reviewed: true }).reviewed).toBe(true)
  })

  it('con los datos completos no queda ningún marcador', () => {
    const full = Object.fromEntries(LEGAL_COMPANY_FIELDS.map((f) => [f, `valor ${f}`])) as Record<
      (typeof LEGAL_COMPANY_FIELDS)[number],
      string
    >
    expect(legalCompanyMissing(full)).toEqual([])
    expect(legalCompanyText('registro', full)).toBe('valor registro')
    expect(legalCompanyText('registro', { ...full, registro: '  ' })).toBe(
      '[Por completar: Identificación tributaria (NIT) y registro]',
    )
  })

  it('fecha de versión en texto', () => {
    expect(legalDateText('2026-11-09')).toBe('9 de noviembre de 2026')
  })
})
