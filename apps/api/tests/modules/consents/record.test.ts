import { CONSENT_PURPOSES, CONSENT_TEXTS } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { consentTextSha256 } from '../../../src/modules/consents/record'

/*
 * Huella de cada versión PUBLICADA de un texto de autorización. La evidencia
 * (`consent_records`) guarda versión + SHA-256: si alguien cambia un texto sin subir su versión,
 * esta prueba falla. Al cambiar un texto: nueva versión (`…/2`) y su huella aquí; las anteriores
 * no se borran (identifican lo que aceptaron los titulares de antes).
 */
const PUBLISHED: Record<string, string> = {
  'portal-contacto/1': '442ea08d90b84643fc8d061c79ac7f71990c4101170c57849f7e48d84737c9a7',
  'portal-visita/1': '822a45b9a36d00e95e38d1e82c8005a655f5cdeec17e4c6a7a936d7a7c348553',
  'publica-solicitud/1': '4b2c96cd34a2b488d499b56b534bb7886522532717a93bdc246ce9e6ad6ea9ab',
  'panel-cuenta/1': '740e4e1803ba0eb08a51ae829ee97f1ce0bbd7e0c6a992b096f8a66990b52505',
  'asistente-aviso/1': '45177b2ca00ff2dae7a30ce08b2c309774c99a97ecb50f1b9551c74499a5b2a6',
  // Declaración del alta manual, confirmación de la revocatoria y constancia de supresión.
  'panel-registro/1': '77928252f80ef304b099a92a944b7b59de4b41be03255d229d0d5d1b28b6844f',
  'revocatoria/1': '082a6e00dfb8b366c823b43a7ba2e6e41630af4bf531f6efa578302afd13ddd9',
  'supresion/1': 'b9ec4f38fc6749c536bb0b032a594249086ff188913aaee4e6445edeb1be0849',
  // El responsable pasa a ser «el operador de la plataforma» (datos configurables).
  'publica-solicitud/2': 'f8d1e8b4579d7f0d2bf96cc43317d19bd739cfd63b81d73d3ed24c3d1678cd17',
  'panel-cuenta/2': '1d09057169c0f5e8a752d8ee00a4883eff8c0935a46a6cf31f32454704053cf8',
  'publica-solicitud/3': 'd569623fc8080e750e2e47e5a837eb876c9e7cc0379731602296555d9fd99d22',
  'panel-cuenta/3': '89f128249db9f8cb3fe095be645c369282b15c2e1c43bcede63fd57ac9cff6b9',
  'portal-contacto-general/2': '69d047b6d354904506c05c97dd52997773b715e92f4f8e338595128d814368e3',
  'portal-contacto-general/1': '501777cc19c343ee4a1fbb8dcbdcaf1d2f3c65188d7858e53fa652820d3862ca',
  // Aviso del asistente en una línea.
  'asistente-aviso/2': '7df83ac8a5f1d320fcc3bd7154113c14a6f02ce5261955c3e7369f5342538c3d',
}

describe('textos de autorización: versión ↔ huella ', () => {
  it('un texto no cambia sin subir su versión', () => {
    for (const p of CONSENT_PURPOSES) {
      const { version } = CONSENT_TEXTS[p]
      expect(PUBLISHED[version], `${version} sin huella registrada`).toBeDefined()
      expect(consentTextSha256(p), `${version} cambió: sube la versión`).toBe(PUBLISHED[version])
    }
  })
})
