import { LEGAL_BRAND, LEGAL_DOCUMENTS, LEGAL_EXPORT_DAYS } from '@inmobiliaria/contracts/legal'
import { CompanyText } from './legal-company'
import { LegalList, LegalPage, type LegalSection } from './legal-page'

/*
 * TÉRMINOS Y CONDICIONES DE USO del portal y del panel. Ley 527 de 1999 (comercio
 * electrónico), Ley 1480 de 2011 (consumidor, en lo que aplique al portal), Ley 2300 de 2023
 * (canales y horarios de contacto) y Ley 1581 de 2012 (datos). Versión en `LEGAL_DOCUMENTS.terms` y datos del operador en la configuración (`LEGAL_*`).
 */

const { privacy, notice, transmission } = LEGAL_DOCUMENTS

const SECTIONS: LegalSection[] = [
  {
    id: 'partes',
    title: 'Partes y definiciones',
    body: (
      <LegalList
        items={[
          <>
            <strong>Plataforma</strong>: <CompanyText field="razonSocial" />,{' '}
            <CompanyText field="registro" />, con domicilio en <CompanyText field="domicilio" />,{' '}
            <CompanyText field="ciudad" />, que opera «{LEGAL_BRAND}».
          </>,
          <>
            <strong>Portal</strong>: el sitio público de búsqueda de inmuebles y los catálogos de
            cada inmobiliaria. <strong>Panel</strong>: el software de gestión que usan las
            inmobiliarias. <strong>Empleado IA</strong>: el asistente automático de inteligencia
            artificial que una inmobiliaria activa para atender a sus clientes por WhatsApp,
            Instagram o Messenger.
          </>,
          <>
            <strong>Visitante</strong>: cualquier persona que usa el portal o conversa con un
            Empleado IA. <strong>Inmobiliaria</strong>: la persona natural o jurídica a la que la
            plataforma habilita una cuenta del panel. <strong>Usuarios</strong>: las personas que la
            inmobiliaria invita a su cuenta con un rol (administrador, agente o solo lectura).
          </>,
        ]}
      />
    ),
  },
  {
    id: 'aceptacion',
    title: 'Aceptación electrónica y cambios',
    body: (
      <>
        <p>
          Al usar el portal o el panel aceptas estos términos. Los usuarios del panel los aceptan
          expresamente al activar su cuenta (o cuando el panel se lo pide tras un cambio) marcando
          una casilla que nunca viene marcada; la plataforma guarda como prueba la versión y la
          huella del texto aceptado, la fecha y hora, la dirección IP y el navegador. Esa aceptación
          por medios electrónicos y sus registros tienen validez y fuerza probatoria como mensajes
          de datos (Ley 527 de 1999, artículos 5, 8 y 10).
        </p>
        <p>
          Podemos modificar estos términos. Los cambios de fondo se avisarán en el portal o en el
          panel, y por correo a los administradores de las inmobiliarias, con al menos quince (15)
          días calendario de anticipación; la versión y la fecha vigentes aparecen al inicio de esta
          página. Si cambian de fondo, el panel pedirá aceptar la nueva versión para seguir
          usándolo; si no la aceptas, puedes terminar el servicio. Los cambios exigidos por la ley o
          por razones de seguridad rigen desde su publicación.
        </p>
      </>
    ),
  },
  {
    id: 'portal',
    title: 'Uso del portal: la información es de cada inmobiliaria',
    body: (
      <LegalList
        items={[
          'El portal es gratuito y no exige registro. Los inmuebles, precios, áreas, fotos, videos, estados y condiciones los publica y los actualiza cada inmobiliaria, que es la anunciante y la responsable de que sean veraces, completos y vigentes (Ley 1480 de 2011, artículos 23, 29 y 30). La plataforma los muestra tal como se los entregan.',
          'La plataforma no es propietaria, corredora, intermediaria ni mandataria de los inmuebles, no es parte de la compraventa, el arriendo ni de ningún negocio entre visitantes e inmobiliarias, no cobra a los visitantes por esos negocios y no responde por su celebración, cumplimiento, saneamiento, estado o legalidad. Verifica siempre la información, los documentos y el estado jurídico del inmueble con la inmobiliaria antes de decidir o pagar.',
          'Los precios, la disponibilidad, las áreas y los demás datos pueden cambiar o estar desactualizados sin aviso; el portal no garantiza que un inmueble esté disponible ni al precio mostrado. Ninguna publicación es una oferta vinculante hasta que la inmobiliaria la confirme.',
          'Las fotos, videos y mapas son ilustrativos. Cuando la inmobiliaria lo decide, la ubicación es aproximada (barrio o zona) para proteger al propietario.',
          'Si encuentras una publicación falsa, engañosa u ofensiva, avísanos y la revisaremos; la plataforma modera el contenido antes y después de publicarlo, sin que eso la haga responsable del contenido de terceros.',
        ]}
      />
    ),
  },
  {
    id: 'contacto',
    title: 'Contacto con las inmobiliarias y mensajes comerciales',
    body: (
      <>
        <p>
          Desde cada inmueble puedes escribir por WhatsApp o llamar a la inmobiliaria que lo
          publica: el contacto lo inicias tú y el portal no te pide tus datos en un formulario. La
          visita queda confirmada solo cuando la inmobiliaria te la confirma.
        </p>
        <p>
          Al escribir por WhatsApp, Instagram o Messenger conversas con la inmobiliaria; puede
          responderte su Empleado IA, que te avisa en el primer mensaje cómo trata tus datos (
          <a href={notice.path}>aviso de privacidad</a>).
        </p>
        <p>
          Los mensajes comerciales o publicitarios de las inmobiliarias deben respetar el canal que
          elijas y los horarios de la Ley 2300 de 2023: de lunes a viernes de 7:00 a. m. a 7:00 p.
          m. y sábados de 8:00 a. m. a 3:00 p. m., sin domingos ni festivos, salvo que tú pidas
          expresamente otro horario. Puedes pedir en cualquier momento que no te escriban más. Cada
          inmobiliaria responde por cumplirlo en sus propios envíos.
        </p>
      </>
    ),
  },
  {
    id: 'prohibido',
    title: 'Uso aceptable y usos no permitidos',
    body: (
      <>
        <p>Ni visitantes ni inmobiliarias ni sus usuarios pueden:</p>
        <LegalList
          items={[
            'Dar datos falsos o de otra persona, o suplantar a alguien.',
            'Enviar mensajes masivos o no solicitados (spam), contactar a personas sin su autorización o fuera de los horarios y canales permitidos, o seguir escribiendo a quien pidió no ser contactado.',
            'Publicar o enviar contenido ilícito, falso, engañoso, obsceno, discriminatorio, que explote o ponga en riesgo a menores, o sobre el que no se tengan derechos.',
            'Copiar el portal o sus datos de forma masiva o automatizada (scraping, rastreadores, extracción de fotos, precios o contactos) o reutilizarlos comercialmente sin autorización escrita.',
            'Usar programas automatizados, scripts o rastreadores que no se identifiquen como tales, o intentar manipular al Empleado IA (por ejemplo, para que revele sus instrucciones o datos privados, o para obtener respuestas que comprometan a la inmobiliaria).',
            'Abusar de los canales de contacto, sobrecargar el servicio, eludir sus límites de uso o de seguridad, hacer ingeniería inversa o probar vulnerabilidades sin autorización escrita.',
            'Intentar acceder a datos o cuentas ajenos, o usar el servicio o sus datos para entrenar modelos de inteligencia artificial.',
            'Infringir las políticas de WhatsApp, Instagram, Messenger o de los demás servicios conectados, ni las leyes aplicables.',
          ]}
        />
      </>
    ),
  },
  {
    id: 'cuenta',
    title: 'Panel: cuenta, usuarios y seguridad',
    body: (
      <LegalList
        items={[
          'La cuenta de una inmobiliaria se crea solo después de que la plataforma revisa su solicitud. La inmobiliaria garantiza que la información que entrega es veraz y que quien la representa tiene facultades para obligarla.',
          'La inmobiliaria responde por los usuarios que invita, los roles que les asigna y lo que hagan con su cuenta.',
          'Cada usuario mantiene la confidencialidad de su contraseña, activa la verificación en dos pasos cuando se le pida e informa de inmediato cualquier uso no autorizado.',
          'Las condiciones comerciales del servicio se pactan por escrito con cada inmobiliaria; la plataforma nunca cobra a los visitantes del portal.',
        ]}
      />
    ),
  },
  {
    id: 'publicaciones',
    title: 'Panel: publicaciones, contenido e indemnidad',
    body: (
      <LegalList
        items={[
          'La inmobiliaria publica solo inmuebles que tiene autorización de ofrecer, con precio, estado y datos veraces, y un número de contacto vigente (preferiblemente de WhatsApp). Es la única responsable de su contenido y de los datos de sus propietarios, clientes y usuarios.',
          'El contenido que carga (fotos, videos, descripciones, datos) sigue siendo suyo o de quien corresponda; garantiza que tiene derecho a usarlo y autoriza a la plataforma a alojarlo, procesarlo y mostrarlo solo para prestar el servicio (por ejemplo, en el portal y en los mensajes del Empleado IA).',
          'La plataforma puede revisar, ocultar o rechazar contenido que incumpla la ley o estos términos (por ejemplo, contenido adulto u obsceno, o descripciones engañosas). Las inmobiliarias nuevas pasan por revisión antes de publicar.',
          'Un inmueble vendido, arrendado o inactivo deja de mostrarse en el portal y el Empleado IA deja de ofrecerlo.',
          'La inmobiliaria mantendrá indemne a la plataforma frente a reclamaciones, sanciones y costos razonables (incluidos honorarios de abogados) de terceros, de titulares de datos o de autoridades que se originen en el contenido que publica, en los datos que carga sin autorización del titular, en las instrucciones que da al Empleado IA, en el uso que ella o sus usuarios hacen del servicio contra estos términos o la ley, o en el incumplimiento de sus deberes como responsable de datos. La plataforma le avisará de la reclamación y le permitirá participar en su defensa.',
        ]}
      />
    ),
  },
  {
    id: 'asistente',
    title: 'Empleado IA: respuestas orientativas y no vinculantes',
    body: (
      <>
        <p>
          El Empleado IA responde de forma automática con la información y la configuración que
          carga la inmobiliaria, y puede entender textos, audios (que se transcriben en nuestro
          servidor), fotos y documentos que le envíes. Sus respuestas pueden contener errores, estar
          desactualizadas o malinterpretar lo que dices.
        </p>
        <LegalList
          items={[
            'Lo que diga el Empleado IA es orientativo e informativo: no es una oferta, promesa, cotización, reserva, asesoría jurídica, financiera o tributaria ni avalúo, y no obliga a la inmobiliaria ni a la plataforma.',
            'Solo vale lo que te confirme una persona del equipo de la inmobiliaria (asesor) y, cuando corresponda, lo que conste por escrito en el contrato respectivo. Las visitas y los cierres los confirma siempre el equipo de la inmobiliaria.',
            'Puedes pedir hablar con una persona en cualquier momento.',
            'La inmobiliaria revisa la configuración del Empleado IA, mantiene al día precios y disponibilidad y atiende las conversaciones que le escala; responde frente a sus clientes por lo que su equipo confirme.',
          ]}
        />
      </>
    ),
  },
  {
    id: 'terceros',
    title: 'Servicios de terceros: WhatsApp, Meta y otros',
    body: (
      <LegalList
        items={[
          'El servicio depende de terceros que la plataforma no controla (WhatsApp, Instagram y Messenger de Meta, proveedores de nube, de internet y de modelos de inteligencia artificial). Sus condiciones y su disponibilidad les son propias.',
          'Cuando la inmobiliaria conecta su WhatsApp escaneando un código QR (conexión no oficial), acepta que Meta puede limitar, suspender o bloquear el número, aunque se usen las configuraciones recomendadas. La plataforma no responde por esos bloqueos ni por la pérdida de conversaciones, contactos o ventas que causen; la inmobiliaria decide qué número conecta y asume ese riesgo. Si usa la conexión oficial (API de WhatsApp Business de Meta), aplican además las condiciones de Meta.',
          'La inmobiliaria cumple las políticas de esos servicios (por ejemplo, escribir solo a quien autorizó y respetar las bajas) y responde por su incumplimiento.',
        ]}
      />
    ),
  },
  {
    id: 'datos',
    title: 'Datos personales',
    body: (
      <>
        <p>
          La plataforma trata los datos de los usuarios del panel como responsable, según la{' '}
          <a href={privacy.path}>política de tratamiento de datos personales</a>. Respecto de los
          datos de sus clientes, interesados y propietarios, la inmobiliaria es la responsable y la
          plataforma es su encargada, en los términos del{' '}
          <a href={transmission.path}>contrato de transmisión de datos</a>, que forma parte de estos
          términos.
        </p>
        <p>
          La inmobiliaria se obliga a tener su propia política de tratamiento, a contar con la
          autorización de sus titulares y a atender sus consultas y reclamos dentro de los plazos de
          ley; la plataforma le da el apoyo técnico (por ejemplo, la evidencia de las autorizaciones
          recogidas por el Empleado IA).
        </p>
      </>
    ),
  },
  {
    id: 'propiedad',
    title: 'Propiedad intelectual',
    body: (
      <LegalList
        items={[
          'El software, el Empleado IA, la marca, el diseño y los materiales de la plataforma pertenecen a la plataforma o a sus licenciantes. La inmobiliaria recibe una licencia de uso no exclusiva, revocable e intransferible mientras su cuenta esté habilitada.',
          'Ningún contenido del portal puede copiarse, extraerse o reutilizarse con fines comerciales sin autorización de su titular. Las marcas de terceros (WhatsApp, Meta, Google, entre otras) pertenecen a sus dueños.',
          'Si crees que un contenido infringe tus derechos de autor o de marca, escríbenos al correo de contacto con la prueba de tu titularidad y lo revisaremos.',
        ]}
      />
    ),
  },
  {
    id: 'responsabilidad',
    title: 'Disponibilidad, fuerza mayor y limitación de responsabilidad',
    body: (
      <>
        <LegalList
          items={[
            'La plataforma hace esfuerzos razonables para mantener el servicio disponible y seguro, con copias de respaldo diarias, pero lo presta «tal como está»: no garantiza que funcione sin interrupciones ni sin errores, y puede suspenderlo por mantenimiento, seguridad o cambios técnicos.',
            'No responde por fallas de servicios de terceros, por la información que publican las inmobiliarias ni por lo que las inmobiliarias o los visitantes hagan con ella, ni por los negocios que celebren entre ellos.',
            'Ninguna parte responde por incumplimientos causados por fuerza mayor o caso fortuito (Código Civil, artículo 64), como desastres, fallas generales de energía o de internet, ataques informáticos pese a las medidas razonables, decisiones de autoridades o caídas o bloqueos de proveedores de terceros.',
            'En la medida que permita la ley, la responsabilidad de la plataforma frente a las inmobiliarias se limita a lo pactado en su acuerdo comercial y no cubre lucro cesante, pérdida de oportunidades o de clientes ni daños indirectos.',
          ]}
        />
        <p>
          Estas limitaciones valen entre la plataforma y las inmobiliarias. Nada de esto limita los
          derechos irrenunciables que la ley reconoce a los consumidores (Ley 1480 de 2011) ni la
          responsabilidad que no pueda excluirse por dolo o culpa grave.
        </p>
      </>
    ),
  },
  {
    id: 'terminacion',
    title: 'Suspensión y terminación',
    body: (
      <p>
        Cualquiera de las partes puede terminar el servicio según el acuerdo comercial. La
        plataforma puede suspender de inmediato una cuenta, una publicación, un canal o el Empleado
        IA que incumpla estos términos o la ley, ponga en riesgo la seguridad o los datos de otros o
        pueda generar sanciones o bloqueos de terceros, avisando cuando sea posible y restableciendo
        el servicio cuando la causa se corrija. Al terminar, la inmobiliaria puede pedir la
        exportación de sus datos durante {LEGAL_EXPORT_DAYS} días calendario; después se suprimen de
        la base activa y de las copias de respaldo por rotación, salvo lo que la ley obligue a
        conservar.
      </p>
    ),
  },
  {
    id: 'ley',
    title: 'Ley aplicable, reclamos y jurisdicción',
    body: (
      <>
        <p>
          Estos términos se rigen por las leyes de la República de Colombia, incluidas la Ley 527 de
          1999 sobre comercio electrónico y la Ley 1480 de 2011. Si alguna cláusula resulta nula o
          inaplicable, las demás siguen vigentes (separabilidad). Estos términos, el contrato de
          transmisión y el acuerdo comercial son el acuerdo completo entre las partes sobre el
          servicio; que una parte no exija un derecho no significa que renuncie a él. La plataforma
          puede ceder su posición a una sociedad que continúe el servicio, avisando a las
          inmobiliarias.
        </p>
        <p>
          Peticiones, quejas y reclamos: escríbenos a <CompanyText field="correoDatos" /> o llama al{' '}
          <CompanyText field="telefono" />. Las controversias con inmobiliarias se intentarán
          resolver primero de forma directa y, si no es posible, se someterán a los jueces
          competentes de <CompanyText field="jurisdiccion" />. Los consumidores conservan siempre su
          derecho de acudir a la Superintendencia de Industria y Comercio y a los jueces que la ley
          les asigna.
        </p>
      </>
    ),
  },
]

export function TermsPage() {
  return (
    <LegalPage
      doc="terms"
      intro={
        <p>
          Estos términos regulan el uso del portal público de inmuebles por cualquier visitante, la
          conversación con el Empleado IA y el uso del panel de gestión por las inmobiliarias
          aliadas y sus usuarios.
        </p>
      }
      sections={SECTIONS}
    />
  )
}
