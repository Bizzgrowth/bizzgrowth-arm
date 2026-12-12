import { LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { CompanyText } from './legal-company'
import { LegalCallout, LegalList, type LegalSection } from './legal-page'

/*
 * Segunda parte de la política de tratamiento: derechos, área de atención, procedimiento
 * de consultas y reclamos (arts. 14–16 Ley 1581; arts. 20–23 Decreto 1377), seguridad,
 * conservación, cookies, RNBD y vigencia.
 */

export const PRIVACY_RIGHTS_SECTIONS: LegalSection[] = [
  {
    id: 'derechos',
    title: 'Tus derechos',
    body: (
      <>
        <p>
          Como titular tienes derecho, de forma gratuita (artículo 8 de la Ley 1581 de 2012), a:
        </p>
        <LegalList
          items={[
            'Conocer, actualizar y rectificar tus datos, también frente a datos parciales, inexactos, incompletos o que induzcan a error.',
            'Pedir prueba de la autorización que otorgaste.',
            'Ser informado, previa solicitud, del uso que se ha dado a tus datos.',
            'Revocar la autorización y pedir la supresión de tus datos cuando no se respeten los principios, derechos y garantías legales, siempre que no exista un deber legal o contractual de conservarlos.',
            'Acceder gratuitamente a tus datos, al menos una vez cada mes calendario y cada vez que esta política cambie de forma sustancial (artículo 21 del Decreto 1377 de 2013).',
            'Presentar quejas ante la Superintendencia de Industria y Comercio después de agotar el trámite de consulta o reclamo ante el responsable o el encargado (artículo 16 de la Ley 1581).',
          ]}
        />
        <p>
          Pueden ejercerlos el titular (acreditando su identidad), sus causahabientes, su
          representante o apoderado, y quien actúe por estipulación a favor de otro (artículo 20 del
          Decreto 1377 de 2013).
        </p>
      </>
    ),
  },
  {
    id: 'atencion',
    title: 'A quién dirigir tu solicitud',
    body: (
      <>
        <LegalList
          items={[
            <>
              <strong>Si eres cliente, interesado o propietario de una inmobiliaria</strong>,
              dirígete a esa inmobiliaria: es la responsable de tus datos. Si nos escribes a
              nosotros, trasladaremos tu solicitud a la inmobiliaria en un máximo de dos (2) días
              hábiles, te lo informaremos y le daremos el apoyo técnico que necesite para responder.
            </>,
            <>
              <strong>
                Si eres usuario del panel o enviaste una solicitud «Publica con nosotros»
              </strong>
              , escríbenos a <CompanyText field="correoDatos" /> o llama al{' '}
              <CompanyText field="telefono" />. Atiende el área de protección de datos de{' '}
              <CompanyText field="razonSocial" />.
            </>,
          ]}
        />
        <p>
          Indica tu nombre, tu número de identificación, el dato o la solicitud (consultar,
          actualizar, rectificar, suprimir, revocar o pedir prueba de la autorización), los
          documentos que quieras hacer valer y un medio para responderte.
        </p>
      </>
    ),
  },
  {
    id: 'procedimiento',
    title: 'Plazos de consultas y reclamos',
    body: (
      <>
        <LegalCallout>
          <ul className="grid gap-2">
            <li>
              <strong className="font-semibold">Consultas</strong>: respuesta en máximo{' '}
              <strong>diez (10) días hábiles</strong> desde que la recibimos; si no es posible, te
              informamos el motivo y respondemos dentro de los cinco (5) días hábiles siguientes
              (artículo 14 de la Ley 1581).
            </li>
            <li>
              <strong className="font-semibold">Reclamos</strong> (corrección, actualización,
              supresión, revocatoria o incumplimiento): respuesta en máximo{' '}
              <strong>quince (15) días hábiles</strong> desde el día siguiente a su recibo;
              prorrogables ocho (8) días hábiles más informando el motivo (artículo 15).
            </li>
          </ul>
        </LegalCallout>
        <LegalList
          items={[
            'Si el reclamo está incompleto, te pedimos completarlo dentro de los cinco (5) días siguientes a su recibo; si pasan dos (2) meses sin que lo completes, se entiende que desististe.',
            'En máximo dos (2) días hábiles desde que el reclamo está completo, el dato queda marcado «reclamo en trámite» hasta que se decida.',
            'Si hablas con una inmobiliaria por WhatsApp, Instagram o Messenger, basta con escribir, por ejemplo, «no autorizo» o «borren mis datos»: el asistente deja de escribirte y de usar tus mensajes, te confirma que recibimos la solicitud y una persona la tramita como reclamo dentro de estos plazos.',
            'La supresión o la revocatoria no proceden mientras exista un deber legal o contractual de conservar el dato; en ese caso te lo explicamos.',
            'Antes de acudir a la Superintendencia de Industria y Comercio debes agotar este trámite (requisito de procedibilidad, artículo 16).',
          ]}
        />
      </>
    ),
  },
  {
    id: 'seguridad',
    title: 'Seguridad',
    body: (
      <LegalList
        items={[
          'Los datos de cada inmobiliaria están aislados en la base de datos (seguridad a nivel de fila): una inmobiliaria no puede ver los de otra.',
          'Contraseñas guardadas solo como huella cifrada (argon2id), verificación en dos pasos y bloqueo ante intentos repetidos.',
          'Acceso por roles (lo que un rol no puede ver no se muestra ni se entrega), registro de auditoría a prueba de manipulación y copias de respaldo diarias verificadas.',
          'Conexiones cifradas (HTTPS); archivos privados disponibles solo con sesión o enlace firmado de corta duración.',
          'Si ocurre un incidente que comprometa datos personales, lo informaremos sin demora a los responsables afectados (las inmobiliarias) y lo reportaremos a la Superintendencia de Industria y Comercio dentro de los quince (15) días hábiles siguientes a su detección, conforme a su Circular Única (Título V) y al artículo 17 literal n de la Ley 1581, y avisaremos a los titulares cuando el riesgo lo justifique.',
        ]}
      />
    ),
  },
  {
    id: 'conservacion',
    title: 'Cuánto tiempo conservamos los datos',
    body: (
      <>
        <p>
          Las bases de datos estarán vigentes mientras la plataforma preste el servicio. Cada dato
          se conserva mientras sea necesario para su finalidad:
        </p>
        <LegalList
          items={[
            'Datos de clientes, interesados y propietarios: mientras la inmobiliaria mantenga su cuenta o hasta que ella o el titular pidan suprimirlos. Al terminar el contrato se entregan a la inmobiliaria si los pide y luego se suprimen.',
            'Cuentas del panel: mientras el usuario esté activo en su inmobiliaria; después, lo que exijan obligaciones legales, contables o de defensa judicial.',
            'Solicitudes «Publica con nosotros» no aprobadas: hasta un (1) año después de su revisión.',
            'Conversaciones, audios, fotos y documentos del chat: son de la inmobiliaria responsable; se conservan mientras ella los necesite para atenderte y se suprimen cuando ella o tú lo pidan, o al terminar su servicio. Las transcripciones de audios se guardan con la conversación.',
            'Registros técnicos de visitantes (IP y navegador): solo el tiempo necesario para la seguridad y la prevención de abusos.',
            'Datos que una ley obligue a conservar (por ejemplo, contables o de defensa judicial): durante el plazo legal, bloqueados para cualquier otro uso.',
            'Evidencia de autorizaciones y registros de auditoría: mientras se traten los datos y el tiempo adicional necesario para demostrar el cumplimiento; no incluyen los datos de contacto del titular.',
          ]}
        />
      </>
    ),
  },
  {
    id: 'cookies',
    title: 'Cookies y almacenamiento en tu navegador',
    body: (
      <p>
        La plataforma usa una cookie de sesión estrictamente necesaria para mantenerte autenticado
        en el panel y guarda en tu navegador preferencias como el tema claro u oscuro. No usamos
        cookies publicitarias ni de terceros para rastrearte.
      </p>
    ),
  },
  {
    id: 'rnbd',
    title: 'Registro Nacional de Bases de Datos',
    body: (
      <p>
        Las bases de datos de las que la plataforma es responsable se inscribirán en el Registro
        Nacional de Bases de Datos (RNBD) de la Superintendencia de Industria y Comercio cuando la
        ley lo exija (Decreto 090 de 2018). Cada inmobiliaria, como responsable de las bases de sus
        clientes y propietarios, decide y atiende su propia inscripción.
      </p>
    ),
  },
  {
    id: 'vigencia',
    title: 'Cambios y vigencia',
    body: (
      <p>
        Esta política (versión {LEGAL_DOCUMENTS.privacy.version}) rige desde su publicación. Si
        cambia de forma sustancial —en especial quién es el responsable o las finalidades—, lo
        informaremos antes de aplicar el cambio y, si hace falta, pediremos una nueva autorización.
        Cada autorización queda asociada a la versión vigente cuando la otorgaste. Los cambios de
        fondo se avisan en el portal o en el panel antes de aplicarse; consulta siempre la versión y
        la fecha al inicio de esta página.
      </p>
    ),
  },
]
