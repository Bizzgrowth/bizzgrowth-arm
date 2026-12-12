import {
  CONSENT_TEXTS,
  type ConsentPurpose,
  LEGAL_BRAND,
  LEGAL_DOCUMENTS,
  messagingNoticeText,
} from '@inmobiliaria/contracts/legal'
import { CompanyText } from './legal-company'
import { LegalCallout, LegalList, LegalPage, type LegalSection } from './legal-page'

/*
 * AVISO DE PRIVACIDAD (art. 14–15 del Decreto 1377 de 2013): versión corta que se muestra o
 * enlaza donde se recogen datos (formularios y primer mensaje del asistente). Incluye el texto
 * EXACTO y la versión de cada autorización que se recoge HOY (CONSENT_TEXTS de contracts), los
 * mismos que guarda la evidencia. los formularios del portal («Quiero que me contacten»,
 * «Solicitar visita», «Déjanos tus datos») se retiraron y ya no se listan; sus textos siguen en
 * contracts como prueba de las autorizaciones dadas antes.
 */

const { privacy, transmission } = LEGAL_DOCUMENTS

const AUTHORIZATIONS: { purpose: ConsentPurpose; where: string }[] = [
  { purpose: 'partner_request', where: '«Publica con nosotros» (inmobiliarias)' },
  { purpose: 'panel_account', where: 'Panel · activar la cuenta desde la invitación' },
  {
    purpose: 'messaging_notice',
    where: 'WhatsApp, Instagram o Messenger · primer mensaje del asistente',
  },
]

function authorizationText(purpose: ConsentPurpose): string {
  return purpose === 'messaging_notice'
    ? messagingNoticeText('[nombre de la inmobiliaria]', `[enlace a este aviso]`)
    : CONSENT_TEXTS[purpose].text
}

const SECTIONS: LegalSection[] = [
  {
    id: 'responsables',
    title: 'Quién es responsable de tus datos',
    body: (
      <LegalList
        items={[
          <>
            Si escribes o llamas a una inmobiliaria desde un inmueble del portal, o conversas con su
            asistente, la <strong>responsable es esa inmobiliaria</strong> (su nombre aparece en la
            ficha del inmueble y en la conversación). La plataforma («{LEGAL_BRAND}», a cargo del
            operador) trata esos datos por su cuenta como <strong>encargada</strong>.
          </>,
          <>
            Si usas el panel o envías la solicitud «Publica con nosotros», la responsable es{' '}
            <CompanyText field="razonSocial" />, <CompanyText field="registro" />, domicilio en{' '}
            <CompanyText field="domicilio" />, <CompanyText field="ciudad" />. Correo:{' '}
            <CompanyText field="correoDatos" />. Teléfono: <CompanyText field="telefono" />.
          </>,
        ]}
      />
    ),
  },
  {
    id: 'finalidad',
    title: 'Para qué se usan',
    body: (
      <>
        <LegalList
          items={[
            'Contactarte sobre el inmueble que te interesa y otros similares, coordinar visitas y atenderte por WhatsApp, Instagram o Messenger, con apoyo de un asistente de inteligencia artificial que siempre puede pasarte con un asesor.',
            'Los mensajes comerciales solo se envían por el canal que elijas y de lunes a viernes de 7:00 a. m. a 7:00 p. m. o sábados de 8:00 a. m. a 3:00 p. m., nunca domingos ni festivos (Ley 2300 de 2023). Puedes pedir que no te escriban más cuando quieras.',
            'Evaluar las solicitudes de inmobiliarias y prestarles el servicio del panel.',
            'Mantener la seguridad del portal y del panel.',
          ]}
        />
        <p>
          No pedimos datos sensibles ni de menores de edad; si alguna vez se pidiera uno, responder
          sería opcional. Algunos proveedores (nube, mensajería, correo, inteligencia artificial)
          tratan los datos por nuestra cuenta, incluso fuera de Colombia, con las garantías de la
          ley (<a href={`${privacy.path}#transmisiones`}>más detalles</a>).
        </p>
      </>
    ),
  },
  {
    id: 'derechos',
    title: 'Tus derechos y cómo ejercerlos',
    body: (
      <>
        <p>
          Puedes conocer, actualizar, rectificar y suprimir tus datos, pedir prueba de tu
          autorización, saber cómo se han usado, revocar la autorización y, después de reclamar ante
          el responsable, acudir a la Superintendencia de Industria y Comercio.
        </p>
        <LegalCallout>
          Escribe a la inmobiliaria que te atendió o, si tu solicitud es con la plataforma, a{' '}
          <CompanyText field="correoDatos" />. Las consultas se responden en máximo diez (10) días
          hábiles y los reclamos en máximo quince (15) días hábiles.
        </LegalCallout>
      </>
    ),
  },
  {
    id: 'politica',
    title: 'Dónde está la política completa',
    body: (
      <p>
        La <a href={privacy.path}>política de tratamiento de datos personales</a> (versión{' '}
        {privacy.version}) detalla las finalidades, los plazos y el procedimiento. Las inmobiliarias
        encuentran sus obligaciones como responsables en el{' '}
        <a href={transmission.path}>contrato de transmisión de datos</a>.
      </p>
    ),
  },
  {
    id: 'autorizaciones',
    title: 'Textos de las autorizaciones',
    body: (
      <>
        <p>
          Estos son los textos exactos que aceptas en cada lugar. Con cada autorización guardamos su
          versión, la fecha, el canal y, en los formularios web, la dirección IP y el navegador.
        </p>
        <div className="grid gap-3">
          {AUTHORIZATIONS.map(({ purpose, where }) => (
            <figure key={purpose} className="grid gap-2 rounded-xl border bg-card p-4">
              <figcaption className="grid justify-items-start gap-1.5 sm:flex sm:items-baseline sm:justify-between sm:gap-3">
                <span className="font-semibold text-foreground text-sm">{where}</span>
                <code className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
                  {CONSENT_TEXTS[purpose].version}
                </code>
              </figcaption>
              <blockquote className="text-pretty text-sm leading-relaxed">
                {authorizationText(purpose)}
              </blockquote>
            </figure>
          ))}
        </div>
      </>
    ),
  },
]

export function NoticePage() {
  return (
    <LegalPage
      doc="notice"
      intro={
        <p>
          Este aviso te cuenta, en pocas palabras, quién trata tus datos personales cuando usas el
          portal de inmuebles, el asistente de las inmobiliarias o el panel, para qué y cómo ejercer
          tus derechos (Ley 1581 de 2012 y Decreto 1377 de 2013).
        </p>
      }
      sections={SECTIONS}
    />
  )
}
