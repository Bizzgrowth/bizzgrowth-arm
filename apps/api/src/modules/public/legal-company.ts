import { type LegalConfig, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'

/*
 * Datos de la empresa que opera la plataforma, para los textos legales públicos (términos,
 * política de datos, aviso de privacidad y contrato de transmisión). Los configura cada instalación
 * con variables `LEGAL_*`; sin ellas las páginas muestran el marcador «Por completar». Solo se
 * publican datos de contacto de la empresa (nunca secretos).
 */

type LegalEnv = Pick<
  AppDeps['env'],
  | 'LEGAL_COMPANY_NAME'
  | 'LEGAL_COMPANY_ID'
  | 'LEGAL_COMPANY_ADDRESS'
  | 'LEGAL_COMPANY_CITY'
  | 'LEGAL_COMPANY_JURISDICTION'
  | 'LEGAL_DATA_EMAIL'
  | 'LEGAL_COMPANY_PHONE'
  | 'LEGAL_REVIEWED'
>

export function legalConfigFromEnv(env: LegalEnv): LegalConfig {
  return {
    company: {
      razonSocial: env.LEGAL_COMPANY_NAME ?? null,
      registro: env.LEGAL_COMPANY_ID ?? null,
      domicilio: env.LEGAL_COMPANY_ADDRESS ?? null,
      ciudad: env.LEGAL_COMPANY_CITY ?? null,
      jurisdiccion: env.LEGAL_COMPANY_JURISDICTION ?? null,
      correoDatos: env.LEGAL_DATA_EMAIL ?? null,
      telefono: env.LEGAL_COMPANY_PHONE ?? null,
    },
    reviewed: env.LEGAL_REVIEWED,
  }
}

/** `GET /public/legal-company`: sin sesión, caché corta (el operador cambia estos datos rara vez). */
export function publicLegalRoutes(deps: Pick<AppDeps, 'env'>) {
  const r = new Hono<AppEnv>()
  r.get('/legal-company', (c) => {
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=60')
    return c.json(ok(legalConfigFromEnv(deps.env)))
  })
  return r
}
