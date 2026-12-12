import { LEGAL_BRAND, LEGAL_DOCUMENTS, LEGAL_EXPORT_DAYS } from '@inmobiliaria/contracts/legal'
import type { ReactNode } from 'react'
import { CompanyText, PendingText } from './legal-company'
import { LegalCallout, LegalList, LegalPage, type LegalSection } from './legal-page'

/*
 * CONTRATO DE TRANSMISIÓN DE DATOS PERSONALES plataforma (encargada) ↔ inmobiliaria
 * (responsable), art. 25 del Decreto 1377 de 2013 y art. 18 de la Ley 1581 de 2012.
 * Forma parte de los términos que acepta la inmobiliaria.
 */

const { privacy, terms } = LEGAL_DOCUMENTS

const SUBPROCESSORS: { who: string; what: string; where: ReactNode }[] = [
  {
    who: 'Alojamiento del servidor y copias de respaldo',
    what: 'Base de datos, archivos subidos y copias de respaldo',
    where: <PendingText>proveedor y país del servidor</PendingText>,
  },
  {
    who: 'Meta Platforms (WhatsApp Business, Instagram y Messenger)',
    what: 'Envío y recepción de mensajes con los clientes de la inmobiliaria',
    where: 'Estados Unidos / Irlanda, según el servicio',
  },
  {
    who: 'Google (modelos Gemini)',
    what: 'Redacción de las respuestas del Empleado IA, interpretación de fotos y documentos y extracción de datos de inmuebles (los audios se transcriben en el servidor propio, sin tercero)',
    where: 'Estados Unidos',
  },
  {
    who: 'Correo electrónico (SMTP)',
    what: 'Invitaciones, avisos de seguridad y notificaciones al equipo',
    where: 'Aún no se usa: se informará el proveedor y su país antes de activarlo',
  },
]

const SECTIONS: LegalSection[] = [
  {
    id: 'partes',
    title: 'Partes',
    body: (
      <LegalList
        items={[
          <>
            <strong>Responsable</strong>: la inmobiliaria titular de la cuenta del panel,
            identificada con los datos de su solicitud y de su acuerdo comercial.
          </>,
          <>
            <strong>Encargada</strong>: <CompanyText field="razonSocial" />,{' '}
            <CompanyText field="registro" />, domicilio en <CompanyText field="domicilio" />,{' '}
            <CompanyText field="ciudad" />, que opera la plataforma «{LEGAL_BRAND}».
          </>,
        ]}
      />
    ),
  },
  {
    id: 'objeto',
    title: 'Objeto y alcance',
    body: (
      <>
        <p>
          La responsable transmite a la encargada los datos personales de sus clientes, interesados,
          propietarios y usuarios para que los trate por su cuenta mientras use la plataforma. El
          tratamiento comprende: recibirlos por el portal y por WhatsApp, Instagram o Messenger;
          almacenarlos, organizarlos y mostrarlos en el panel; enviar y recibir mensajes; procesar
          las conversaciones con el asistente de inteligencia artificial; publicar los inmuebles en
          el portal; hacer copias de respaldo; y suprimirlos.
        </p>
        <p>
          Las finalidades son las que la responsable informó a sus titulares en su propia política y
          autorización: atender solicitudes sobre inmuebles, contactar, coordinar visitas y
          gestionar la relación comercial.
        </p>
      </>
    ),
  },
  {
    id: 'instrucciones',
    title: 'Instrucciones de la responsable',
    body: (
      <p>
        La configuración que la responsable hace en el panel (usuarios y roles, canales conectados,
        asistente, automatizaciones, contactos excluidos, publicación de inmuebles) y sus
        solicitudes escritas son sus instrucciones documentadas. La encargada no trata los datos
        para fines propios ni distintos de esas instrucciones y avisa a la responsable si considera
        que una instrucción infringe la ley.
      </p>
    ),
  },
  {
    id: 'responsable',
    title: 'Obligaciones de la inmobiliaria (responsable)',
    body: (
      <LegalList
        items={[
          'Tener su propia política de tratamiento de datos y su aviso de privacidad, publicados y al alcance de sus titulares.',
          'Contar con la autorización previa, expresa e informada de sus titulares antes de registrarlos en el panel o escribirles por primera vez, y conservar la prueba cuando la obtenga fuera de la plataforma.',
          'Atender las consultas y reclamos de sus titulares dentro de los plazos de ley (10 y 15 días hábiles) y comunicar a la encargada las correcciones, supresiones y revocatorias.',
          'No cargar datos sensibles ni de menores de edad salvo cuando sea estrictamente necesario y con la autorización especial que exige la ley.',
          'Respetar la lista de contactos excluidos y las solicitudes de no contacto, y enviar mensajes comerciales solo por el canal elegido por el titular y en los horarios de la Ley 2300 de 2023 (lunes a viernes de 7:00 a. m. a 7:00 p. m.; sábados de 8:00 a. m. a 3:00 p. m.; nunca domingos ni festivos).',
          'Configurar y supervisar el Empleado IA (instrucciones, precios, disponibilidad) y atender las conversaciones que escale: sus respuestas son orientativas y la responsable responde por lo que su equipo confirme.',
          'Responder por las integraciones y los canales que active (por ejemplo, un WhatsApp conectado por QR, que Meta puede bloquear) y por los datos que cargue sin autorización de su titular, manteniendo indemne a la encargada en los términos de los términos y condiciones.',
          'Inscribir sus bases de datos en el Registro Nacional de Bases de Datos cuando la ley se lo exija.',
        ]}
      />
    ),
  },
  {
    id: 'encargada',
    title: 'Obligaciones de la plataforma (encargada)',
    body: (
      <LegalList
        items={[
          'Tratar los datos solo según las instrucciones de la responsable, los principios de la Ley 1581 de 2012 y la política de la responsable.',
          'Guardar confidencialidad, también después de terminar el contrato, y permitir el acceso solo al personal que lo necesite, obligado a la misma reserva.',
          'Mantener las medidas de seguridad de este contrato y mejorarlas según el riesgo.',
          'Dar a la responsable las herramientas para consultar, actualizar, rectificar y suprimir datos y para consultar la evidencia de las autorizaciones recogidas en el portal y por el asistente.',
          'Actualizar, rectificar o suprimir los datos que la responsable le reporte dentro de los cinco (5) días hábiles siguientes a su recibo, y registrar la leyenda «reclamo en trámite» cuando corresponda.',
          'Trasladar a la responsable, en máximo dos (2) días hábiles, toda consulta o reclamo de un titular que reciba directamente.',
          'Abstenerse de circular información que esté siendo controvertida por el titular o cuyo bloqueo haya ordenado la Superintendencia de Industria y Comercio.',
          'Informar a la responsable y a la Superintendencia de Industria y Comercio los incidentes de seguridad que afecten los datos (cláusula de incidentes).',
        ]}
      />
    ),
  },
  {
    id: 'seguridad',
    title: 'Medidas de seguridad',
    body: (
      <LegalList
        items={[
          'Aislamiento de los datos de cada inmobiliaria en la base de datos (seguridad a nivel de fila) y control de acceso por roles.',
          'Contraseñas con huella cifrada (argon2id), verificación en dos pasos y bloqueo ante intentos repetidos.',
          'Registro de auditoría a prueba de manipulación de las acciones sensibles.',
          'Conexiones cifradas (HTTPS); archivos privados solo con sesión o enlace firmado de corta duración.',
          'Copias de respaldo diarias verificadas con rotación (7 diarias y 4 semanales).',
          'Filtro que impide que el asistente revele datos privados y moderación del contenido publicado.',
        ]}
      />
    ),
  },
  {
    id: 'subencargados',
    title: 'Subencargados y transmisiones internacionales',
    body: (
      <>
        <p>
          La responsable autoriza a la encargada a apoyarse en los subencargados de esta lista, que
          asumen obligaciones de seguridad y confidencialidad equivalentes. Algunos tratan datos
          fuera de Colombia, en países con nivel adecuado de protección según la Superintendencia de
          Industria y Comercio o con garantías contractuales (artículo 26 de la Ley 1581 de 2012).
          La encargada avisará con al menos treinta (30) días de anticipación cualquier cambio de
          subencargado; si la responsable se opone, puede terminar el servicio.
        </p>
        {/* Móvil: una tarjeta por proveedor (sin tabla con scroll lateral). */}
        <ul className="grid gap-3 sm:hidden">
          {SUBPROCESSORS.map((s) => (
            <li key={s.who} className="grid gap-1.5 rounded-xl border bg-card p-4 text-sm">
              <p className="font-semibold text-foreground">{s.who}</p>
              <p>{s.what}</p>
              <p className="text-muted-foreground">
                <span className="font-medium text-foreground">Dónde: </span>
                {s.where}
              </p>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-hidden rounded-xl border sm:block">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Subencargados de la plataforma</caption>
            <thead className="bg-muted/50 text-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Proveedor
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Para qué
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Dónde
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {SUBPROCESSORS.map((s) => (
                <tr key={s.who} className="align-top">
                  <td className="px-3 py-2">{s.who}</td>
                  <td className="px-3 py-2">{s.what}</td>
                  <td className="px-3 py-2">{s.where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    ),
  },
  {
    id: 'incidentes',
    title: 'Incidentes de seguridad',
    body: (
      <p>
        Si la encargada detecta un incidente que comprometa datos de la responsable, se lo informará
        sin demora injustificada y a más tardar dentro de las setenta y dos (72) horas siguientes,
        con lo que se sepa (qué datos, cuántos titulares, medidas tomadas), y lo reportará a la
        Superintendencia de Industria y Comercio dentro de los quince (15) días hábiles siguientes a
        su detección, por los medios que esta fije. La responsable reporta los incidentes de las
        bases que ella deba inscribir en el Registro Nacional de Bases de Datos. Ambas partes
        colaborarán para mitigar el daño y avisar a los titulares cuando corresponda.
      </p>
    ),
  },
  {
    id: 'verificacion',
    title: 'Verificación',
    body: (
      <p>
        A solicitud razonable de la responsable, la encargada le entregará la información necesaria
        para demostrar el cumplimiento de este contrato (medidas de seguridad, registro de auditoría
        de su cuenta, lista de subencargados).
      </p>
    ),
  },
  {
    id: 'terminacion',
    title: 'Duración, devolución y supresión',
    body: (
      <>
        <p>
          Este contrato rige mientras la responsable tenga una cuenta en la plataforma y mientras la
          encargada conserve sus datos.
        </p>
        <LegalCallout>
          Al terminar el servicio, la responsable puede pedir la exportación de sus datos durante{' '}
          {LEGAL_EXPORT_DAYS} días calendario. Después, la encargada los suprime de la base activa;
          las copias de respaldo se eliminan por rotación en un máximo de 35 días adicionales. Solo
          se conserva lo que la ley obligue (por ejemplo, la evidencia de autorizaciones y la
          auditoría, sin datos de contacto).
        </LegalCallout>
      </>
    ),
  },
  {
    id: 'aceptacion',
    title: 'Responsabilidad, aceptación y ley aplicable',
    body: (
      <p>
        Cada parte responde por el incumplimiento de sus propias obligaciones frente a los titulares
        y a la autoridad; la encargada no responde por tratamientos hechos siguiendo las
        instrucciones de la responsable ni por datos que esta cargue sin autorización. Las
        limitaciones de responsabilidad e indemnidad de los términos y condiciones aplican a este
        contrato. Si hay contradicción en materia de datos personales, prevalece este contrato. Este
        contrato forma parte de los <a href={terms.path}>términos y condiciones</a>; la inmobiliaria
        lo acepta al firmar su acuerdo comercial o al activar la cuenta de su administrador. Se rige
        por la ley colombiana. La política de la encargada para sus propios datos está en la{' '}
        <a href={privacy.path}>política de tratamiento</a>.
      </p>
    ),
  },
]

export function TransmissionPage() {
  return (
    <LegalPage
      doc="transmission"
      intro={
        <p>
          Contrato entre cada inmobiliaria (responsable del tratamiento de los datos de sus
          clientes, interesados y propietarios) y la plataforma (encargada), conforme al artículo 25
          del Decreto 1377 de 2013 y al artículo 18 de la Ley 1581 de 2012.
        </p>
      }
      sections={SECTIONS}
    />
  )
}
