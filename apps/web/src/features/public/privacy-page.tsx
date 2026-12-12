import { LEGAL_BRAND, LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { CompanyText, PendingText } from './legal-company'
import { LegalCallout, LegalList, LegalPage, type LegalSection } from './legal-page'
import { PRIVACY_RIGHTS_SECTIONS } from './privacy-rights'

/*
 * POLÍTICA DE TRATAMIENTO DE DATOS PERSONALES Contenido mínimo del art. 13 del Decreto
 * 1377 de 2013 (compilado en el Decreto 1074 de 2015): responsable y sus datos, tratamiento y
 * finalidades, derechos, área de atención, procedimiento y vigencia. Versión en
 * `LEGAL_DOCUMENTS.privacy` (contracts); datos de la empresa en `LEGAL_COMPANY`.
 */

const { notice, transmission, terms } = LEGAL_DOCUMENTS

const SECTIONS: LegalSection[] = [
  {
    id: 'responsable',
    title: 'Quién trata tus datos',
    body: (
      <>
        <p>
          <CompanyText field="razonSocial" />, <CompanyText field="registro" />, con domicilio en{' '}
          <CompanyText field="domicilio" />, <CompanyText field="ciudad" />, que opera esta
          plataforma y su portal «{LEGAL_BRAND}» (en adelante, «el operador» o «la plataforma»).
          Correo para datos personales: <CompanyText field="correoDatos" />. Teléfono:{' '}
          <CompanyText field="telefono" />.
        </p>
        <p>
          Si el operador está constituido fuera de Colombia, igualmente trata datos de personas en
          Colombia y se somete a la ley colombiana de protección de datos (artículo 2 de la Ley 1581
          de 2012).
        </p>
        <p>La plataforma actúa en dos calidades distintas, según de quién sean los datos:</p>
        <LegalList
          items={[
            <>
              <strong>Responsable</strong> de los datos de las personas que usan el panel (usuarios
              de las inmobiliarias), de quienes envían la solicitud «Publica con nosotros» y de los
              datos técnicos de quienes visitan el portal.
            </>,
            <>
              <strong>Encargada</strong> de los datos de los clientes, interesados y propietarios de
              cada inmobiliaria (conversaciones de WhatsApp, Instagram o Messenger y lo que la
              inmobiliaria registre en el panel). Sobre esos datos la{' '}
              <strong>responsable es la inmobiliaria</strong>: ella decide para qué se usan, debe
              contar con tu autorización y atender tus solicitudes. La plataforma solo los trata por
              cuenta de la inmobiliaria y según sus instrucciones, conforme al{' '}
              <a href={transmission.path}>contrato de transmisión de datos</a>.
            </>,
          ]}
        />
      </>
    ),
  },
  {
    id: 'definiciones',
    title: 'Definiciones',
    body: (
      <LegalList
        items={[
          <>
            <strong>Titular</strong>: la persona natural cuyos datos se tratan.
          </>,
          <>
            <strong>Dato personal</strong>: cualquier información que identifica o puede identificar
            a una persona natural (nombre, número de celular, correo, dirección IP…).
          </>,
          <>
            <strong>Dato sensible</strong>: el que afecta la intimidad o puede generar
            discriminación (salud, origen racial o étnico, orientación política o sexual,
            convicciones religiosas, datos biométricos, entre otros).
          </>,
          <>
            <strong>Responsable</strong>: quien decide sobre la base de datos y su tratamiento.{' '}
            <strong>Encargado</strong>: quien trata los datos por cuenta del responsable.
          </>,
          <>
            <strong>Tratamiento</strong>: cualquier operación sobre datos personales (recolección,
            almacenamiento, uso, circulación o supresión).
          </>,
          <>
            <strong>Transmisión</strong>: comunicación de datos a un encargado, dentro o fuera de
            Colombia, para que los trate por cuenta del responsable. <strong>Transferencia</strong>:
            envío a otro responsable.
          </>,
          <>
            <strong>Autorización</strong>: consentimiento previo, expreso e informado del titular.{' '}
            <strong>Aviso de privacidad</strong>: comunicación que informa al titular sobre esta
            política y cómo acceder a ella.
          </>,
        ]}
      />
    ),
  },
  {
    id: 'principios',
    title: 'Principios que seguimos',
    body: (
      <p>
        Aplicamos los principios del artículo 4 de la Ley 1581 de 2012: legalidad, finalidad (cada
        dato con un propósito legítimo e informado), libertad (solo con tu autorización), veracidad,
        transparencia, acceso y circulación restringida, seguridad y confidencialidad. Pedimos solo
        los datos necesarios para cada finalidad (minimización).
      </p>
    ),
  },
  {
    id: 'datos',
    title: 'Qué datos tratamos',
    body: (
      <LegalList
        items={[
          <>
            <strong>Usuarios del panel</strong> (responsable: la plataforma): nombre, correo,
            celular, cargo o rol, foto de perfil opcional, contraseña (solo su huella cifrada),
            segundo factor de autenticación y registros de acceso y seguridad (fecha, dirección IP y
            navegador).
          </>,
          <>
            <strong>Solicitudes «Publica con nosotros»</strong> (responsable: la plataforma):
            nombre, cargo, correo y celular de quien la envía y los datos de la inmobiliaria.
          </>,
          <>
            <strong>Visitantes del portal</strong> (responsable: la plataforma): dirección IP y
            navegador, solo para seguridad y prevención de abusos. No pedimos registro para buscar
            inmuebles.
          </>,
          <>
            <strong>Clientes e interesados de cada inmobiliaria</strong> (responsable: la
            inmobiliaria; la plataforma es encargada): nombre, celular o usuario de Instagram o
            Messenger, correo si lo compartes, preferencias de búsqueda (zona, presupuesto, tipo de
            inmueble), mensajes de la conversación, solicitudes de visita, citas e historial de
            atención.
          </>,
          <>
            <strong>Propietarios de inmuebles</strong> (responsable: la inmobiliaria): nombre, datos
            de contacto y la información de sus inmuebles que la inmobiliaria registre.
          </>,
        ]}
      />
    ),
  },
  {
    id: 'finalidades',
    title: 'Para qué los usamos',
    body: (
      <>
        <p>Según la base de datos, las finalidades son:</p>
        <LegalList
          items={[
            'Usuarios del panel: crear y proteger la cuenta, autenticar (incluida la verificación en dos pasos), prestar el servicio contratado, dar soporte, enviar avisos de seguridad y del servicio, y conservar registros de auditoría.',
            'Solicitudes «Publica con nosotros»: evaluar la solicitud, contactar a quien la envía y, si se acuerda, crear la cuenta de la inmobiliaria.',
            'Visitantes del portal: mantener el portal seguro (límites de uso, prevención de fraude y de envíos automáticos) y obtener estadísticas agregadas que no identifican a nadie.',
            'Clientes e interesados (por cuenta de la inmobiliaria): atender la solicitud sobre un inmueble, contactar por el medio elegido (incluido WhatsApp), responder con el asistente automático, enviar fichas de inmuebles similares, coordinar y recordar visitas y escalar la conversación a un asesor.',
            'Propietarios (por cuenta de la inmobiliaria): gestionar sus inmuebles, coordinar la disponibilidad para visitas y comunicar novedades.',
          ]}
        />
        <p>
          No vendemos datos personales ni los usamos para publicidad de terceros. Si una finalidad
          nueva lo requiere, pediremos una nueva autorización.
        </p>
      </>
    ),
  },
  {
    id: 'sensibles-menores',
    title: 'Datos sensibles y de menores de edad',
    body: (
      <>
        <p>
          No pedimos datos sensibles. Si alguna vez se solicitara uno, responderlo será siempre{' '}
          <strong>opcional</strong> y se informará cuál es y para qué (artículo 6 de la Ley 1581 de
          2012). Te pedimos no escribir en las conversaciones información sensible que no sea
          necesaria (por ejemplo, de salud); si la recibimos, la inmobiliaria puede suprimirla.
        </p>
        <p>
          El portal y el asistente están dirigidos a personas mayores de edad. No recolectamos
          intencionalmente datos de niñas, niños y adolescentes; si un menor nos escribe, sus datos
          solo se tratan respetando su interés superior y con la autorización de su representante
          legal (artículo 7 de la Ley 1581 y artículo 12 del Decreto 1377 de 2013).
        </p>
      </>
    ),
  },
  {
    id: 'autorizacion',
    title: 'Cómo pedimos tu autorización y qué guardamos',
    body: (
      <>
        <p>
          Tratamos datos con tu autorización previa, expresa e informada, salvo los casos en que la
          ley no la exige (artículo 10 de la Ley 1581 de 2012). La obtenemos así:
        </p>
        <LegalList
          items={[
            'En el formulario «Publica con nosotros» (inmobiliarias): con una casilla NO marcada de antemano, sin la cual el formulario no se envía.',
            'Al activar una cuenta del panel desde la invitación: aceptando los términos y la autorización de datos.',
            'En WhatsApp, Instagram o Messenger: la primera vez que el asistente responde, envía un aviso con quién trata tus datos, para qué, tus derechos y el enlace a esta política; continuar la conversación es una conducta inequívoca de autorización (artículo 7 del Decreto 1377 de 2013). Puedes pedir en cualquier momento que no te escriban más.',
          ]}
        />
        <LegalCallout>
          <strong className="font-semibold">Evidencia de cada autorización.</strong> Guardamos la
          versión y la huella digital (SHA-256) del texto exacto que aceptaste, la fecha y hora, la
          dirección IP y el navegador (en los formularios web), el canal y la referencia de la
          solicitud. La inmobiliaria responsable puede consultarla y tú puedes pedir una copia
          (artículo 8 literal b de la Ley 1581).
        </LegalCallout>
      </>
    ),
  },
  {
    id: 'inteligencia-artificial',
    title: 'Empleado IA (inteligencia artificial)',
    body: (
      <>
        <p>
          Cada inmobiliaria puede activar un Empleado IA, un asistente automático que conversa por
          WhatsApp, Instagram o Messenger. Para responder, lee los mensajes de la conversación y un
          resumen de lo que ya conversaste, y entiende audios (los transcribimos en nuestro propio
          servidor), fotos y documentos que envíes. A un proveedor de modelos de lenguaje (Google,
          con sus modelos Gemini) le enviamos solo el texto, las imágenes o los documentos
          necesarios y la información de los inmuebles. Ese proveedor actúa como subencargado y su
          servicio se contrata con condiciones que limitan el uso de los datos a prestar el servicio
          a la plataforma, sin entrenar sus modelos con ellos. La plataforma no entrena modelos
          propios con las conversaciones de los titulares.
        </p>
        <LegalList
          items={[
            'Aplicamos los criterios de idoneidad, necesidad, razonabilidad y proporcionalidad y la responsabilidad demostrada que pide la Superintendencia de Industria y Comercio para el uso de datos personales en sistemas de inteligencia artificial (Circular Externa 002 de 2024): solo se usan los datos necesarios, con medidas de seguridad y evidencia de cada autorización.',
            'Antes de enviar cada respuesta, un filtro impide que salgan datos privados (de propietarios, direcciones exactas no publicadas u otros clientes).',
            'El Empleado IA no toma decisiones con efectos jurídicos sobre ti: organiza la atención (por ejemplo, califica el interés) y no celebra contratos ni da por cerrado un negocio. Sus respuestas son orientativas y solo vale lo que confirme un asesor (ver los términos y condiciones).',
            'Puedes pedir hablar con una persona en cualquier momento; el Empleado IA escala la conversación al equipo de la inmobiliaria.',
          ]}
        />
      </>
    ),
  },
  {
    id: 'comunicaciones',
    title: 'Cómo y cuándo te contactamos',
    body: (
      <>
        <p>
          Solo te escribimos por el canal por el que nos contactaste o el que autorices. Los
          mensajes comerciales o publicitarios (por ejemplo, fichas de inmuebles similares) deben
          enviarse de lunes a viernes de 7:00 a. m. a 7:00 p. m. y sábados de 8:00 a. m. a 3:00 p.
          m., nunca domingos ni festivos, salvo que pidas expresamente otro horario (Ley 2300 de
          2023). Los avisos de una cita que tú agendaste o la respuesta a un mensaje tuyo no son
          publicidad.
        </p>
        <p>
          Puedes dejar de recibir mensajes cuando quieras escribiendo «no me escriban más» o «STOP»;
          lo respetamos de inmediato y no te condicionamos ningún servicio a aceptar mensajes
          comerciales.
        </p>
      </>
    ),
  },
  {
    id: 'transmisiones',
    title: 'Proveedores y datos fuera de Colombia',
    body: (
      <>
        <p>
          Para prestar el servicio usamos proveedores que tratan datos por nuestra cuenta
          (encargados), algunos con servidores fuera de Colombia: alojamiento en la nube, mensajería
          (Meta Platforms para WhatsApp, Instagram y Messenger, u otro proveedor de WhatsApp que
          elija la inmobiliaria), correo electrónico e inteligencia artificial (Google). Nuestro
          servidor está alojado con <PendingText>proveedor y país del servidor</PendingText> y el
          formulario «Publica con nosotros» usa Cloudflare Turnstile (captcha) para frenar envíos
          automáticos. Esto es una <strong>transmisión</strong> de datos a encargados (artículos 25
          y 26 del Decreto 1377 de 2013), con obligaciones de confidencialidad, seguridad y uso
          limitado a la finalidad.
        </p>
        <p>
          Cuando los datos salen del país, lo hacemos hacia países con un nivel adecuado de
          protección según la Superintendencia de Industria y Comercio o con las garantías del
          contrato de transmisión (artículo 26 de la Ley 1581 de 2012). La lista actualizada de
          proveedores y países está disponible a solicitud en <CompanyText field="correoDatos" />.
          Las inmobiliarias la reciben como anexo del{' '}
          <a href={transmission.path}>contrato de transmisión</a>.
        </p>
      </>
    ),
  },
]

export function PrivacyPage() {
  return (
    <LegalPage
      doc="privacy"
      intro={
        <>
          <p>
            Respetamos tu derecho fundamental de hábeas data (artículo 15 de la Constitución
            Política). Esta política explica quién trata tus datos personales, para qué, cuáles son
            tus derechos y cómo ejercerlos, conforme a la Ley 1581 de 2012, el Decreto 1377 de 2013
            (compilado en el Decreto 1074 de 2015) y las instrucciones de la Superintendencia de
            Industria y Comercio (SIC).
          </p>
          <p className="text-base">
            Versión resumida: <a href={notice.path}>aviso de privacidad</a>. Uso del portal y del
            panel: <a href={terms.path}>términos y condiciones</a>.
          </p>
        </>
      }
      sections={[...SECTIONS, ...PRIVACY_RIGHTS_SECTIONS]}
    />
  )
}
