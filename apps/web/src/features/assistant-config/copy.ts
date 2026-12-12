import type { AssistantNodes } from '@inmobiliaria/contracts'

/*
 * Textos del módulo Asistente en lenguaje simple (sin jerga técnica). Los NOMBRES de los campos
 * vienen de contracts (`ASSISTANT_FIELD_LABELS`, los mismos de las diferencias entre versiones);
 * aquí van la ayuda de cada campo y el nombre de cada opción. Tipado contra los esquemas: un
 * campo nuevo sin ayuda no compila.
 */

type FieldHelp = {
  [N in keyof AssistantNodes]: Record<Exclude<keyof AssistantNodes[N], 'enabled'>, string>
}

export const FIELD_HELP: FieldHelp = {
  welcome: {
    assistant_name:
      'Cómo se presenta. Vacío = «el asistente virtual de» y el nombre de tu inmobiliaria.',
    greeting_guide:
      'Una guía, no un texto fijo: el Empleado IA la adapta a cada cliente (por ejemplo, «saluda, cuenta que somos expertos en arriendos en Laureles y pregunta qué busca»).',
    mention_catalog: 'Al presentarse, ofrece el enlace a todas tus propiedades publicadas.',
  },
  hours: {
    after_hours_mode:
      'Qué hace cuando el equipo no está (el horario se edita en Configuración › General).',
    after_hours_guide: 'Indicaciones extra para responder fuera del horario.',
    holidays_closed: 'Los festivos de Colombia cuentan como días sin atención del equipo.',
  },
  qualification: {
    questions:
      'Lo que intenta saber del cliente. Las obligatorias son el mínimo antes de buscar propiedades.',
    custom_questions: 'Preguntas propias de tu inmobiliaria (máximo 3).',
    strategy: 'Si primero muestra opciones o primero pregunta.',
    max_questions_per_message:
      'Cuántas preguntas hace en un mismo mensaje. Menos se siente más natural.',
  },
  search: {
    max_properties: 'Cuántas propiedades muestra en cada respuesta.',
    list_max:
      'Cuántos inmuebles muestra en el listado (un solo mensaje, destacados primero). El resto queda en el enlace al catálogo.',
    auto_album:
      'Envía fotos al presentar un inmueble sin que el cliente las pida. Apagado, las envía solo cuando pide una propiedad o pide fotos.',
    media_per_property: 'Máximo de fotos de una misma propiedad en una respuesta.',
    media_per_turn:
      'Máximo de fotos y videos en una respuesta, sumando todas las propiedades. Evita llenar el chat.',
    assistant_media_max:
      'Cuántas fotos y videos puede elegir quien publica en cada propiedad para que el Empleado IA los envíe (casilla «Enviar por WhatsApp»).',
    card_fields: 'Qué datos lleva la ficha de cada propiedad en el chat.',
    catalog_link: 'Agrega el enlace «ver todas» a tu catálogo en línea.',
    no_results: 'Qué hace si no encuentra nada con lo que pide el cliente.',
  },
  scheduling: {
    duration_minutes: 'Cuánto dura cada visita en la agenda.',
    buffer_minutes: 'Tiempo libre entre una visita y la siguiente del mismo asesor.',
    min_notice_hours: 'Con cuánta anticipación mínima se puede agendar.',
    horizon_days: 'Hasta cuántos días hacia adelante ofrece horarios.',
    slots_to_offer: 'Cuántas opciones de horario propone a la vez.',
    required_data:
      'Lo que pide antes de agendar. Solo el nombre completo es obligatorio: si el cliente no tiene la cédula o no quiere darla, agenda igual y se la pide antes de la visita.',
    allow_reschedule: 'El cliente puede cambiar la hora de su visita desde el chat.',
    max_reschedules: 'Cuántas veces puede cambiarla. Después se pasa a un asesor.',
    allow_cancel: 'El cliente puede cancelar su visita desde el chat.',
    offer_rebook_on_cancel: 'Al cancelar, el Empleado IA ofrece una nueva fecha.',
    late_cancel_hours: 'Cancelar con menos horas que esto se marca como cancelación tardía.',
    auto_confirm:
      'La visita que agenda o cambia el Empleado IA queda confirmada sola si la agenda ya validó el horario y el propietario no exige aprobación. Apagado: queda agendada hasta que el equipo la confirme.',
    companions_before_booking:
      'Si van varias personas: encendido, no agenda hasta tener el nombre de cada acompañante (la cédula nunca frena la cita). Apagado (recomendado): agenda con los datos de quien escribe y pide los de los acompañantes antes de la visita, sin perderla.',
  },
  reminders: {
    first_reminder:
      'Un recordatorio adicional con más anticipación (apagado por defecto: basta el final). Siempre en horario permitido.',
    first_reminder_hours:
      'Cuántas horas antes de la visita sale el primer recordatorio. Si cae de noche, domingo o festivo, sale en el último momento permitido anterior.',
    ask_confirmation:
      'Le pide responder SÍ o NO. Si el primer recordatorio no sale, la pregunta va en el final.',
    final_reminder:
      'Poco antes de la visita le envía el recordatorio con la dirección (y el SÍ/NO si el primero no sale). Si a esa hora no se le puede escribir (antes de las 7 a. m., domingo o festivo), no sale: nunca se adelanta a la noche anterior.',
    final_reminder_hours: 'Cuántas horas antes de la visita sale el recordatorio final (1 a 3).',
    min_gap_hours:
      'Si el primer recordatorio quedaría a menos de estas horas de agendar (o del final), no se envía: el cliente acaba de hablar con el Empleado IA.',
    final_min_gap_minutes:
      'Si se agendó hace menos de estos minutos, el recordatorio final no sale: el cliente tiene todo fresco.',
    decline_cancels:
      'Si el cliente responde NO, la visita se cancela sola y se libera el horario. Apagado: la visita sigue agendada y se avisa al asesor para que lo llame.',
    offer_reschedule:
      'La confirmación llega con dos opciones que se pulsan: «Sí, voy» y «Reprogramar». Si elige reprogramar, la visita sigue agendada, se avisa al asesor y el Empleado IA le ofrece los horarios libres. Por la API oficial, fuera de las 24 h solo puede salir la plantilla aprobada (SÍ/NO).',
    unconfirmed_alert:
      'Si el cliente no responde al SÍ/NO, el equipo recibe un aviso (una sola vez por visita) para llamarlo o escribirle. No sale si la visita ya se confirmó, canceló o realizó.',
    unconfirmed_alert_minutes:
      'Minutos después de pedirle la confirmación para avisar al equipo. Con el recordatorio final 1 h antes, 30 min deja tiempo de llamarlo antes de la visita.',
    no_show_minutes:
      'Minutos después de la hora de la visita para preguntarle al asesor si se hizo.',
    no_show_alert_after: 'Inasistencias de un cliente para mostrar la alerta en su tarjeta.',
    late_cancel_notify: 'A quién avisar cuando un cliente cancela tarde.',
  },
  escalation: {
    reasons:
      'Cuándo pasa la conversación a una persona del equipo. Los tres primeros siempre escalan.',
    client_message_guide: 'Qué le dice al cliente al pasarlo con un asesor.',
    pause_bot:
      'Cuando el cliente pide una persona, se queja o negocia, el Empleado IA deja de responder en esa conversación.',
    keep_active_on_info:
      'Si falta un dato o la pregunta la debe confirmar un asesor, el equipo recibe el aviso y el Empleado IA sigue atendiendo al cliente (el chat no se marca como escalado).',
  },
  knowledge: {
    precision:
      'Qué tan parecido debe ser un documento a la pregunta para usarlo. Estricta = menos datos pero más seguros.',
    top_k: 'Cuántos fragmentos de tus documentos puede leer para cada respuesta.',
    max_context_chars: 'Cuánto texto de tus documentos lee como máximo en cada respuesta.',
    use_when: 'Si consulta tus documentos solo cuando le preguntan o siempre que sirvan.',
    chunk_chars:
      'Tamaño de los trozos en que se leen tus documentos. Cambiarlo vuelve a procesarlos al publicar.',
    chunk_overlap: 'Texto que se repite entre un trozo y el siguiente para no cortar ideas.',
  },
  memory: {
    depth: 'Cuánto de la conversación tiene presente. Amplia recuerda más, pero cuesta más.',
  },
  rules: {
    never_say:
      'Frases o temas que nunca debe decir. Con «Bloquear», se quitan de la respuesta aunque el Empleado IA las escriba.',
    out_of_scope:
      'Temas que no atiende (por ejemplo «asesoría jurídica»): los declina con amabilidad y ofrece un asesor.',
    extra_instructions:
      'Lo que el Empleado IA debe saber de tu inmobiliaria. Siempre va debajo de las garantías fijas: nunca las reemplaza.',
    abuse_protection:
      'Si detecta un bot ajeno (respuestas automáticas), mensajes repetidos, sin sentido o una ráfaga, deja de responder en ese chat y te deja una nota interna explicando por qué. El cliente no recibe nada y sus mensajes se guardan.',
    abuse_flood_messages:
      'Cuántos mensajes en 2 minutos cuentan como ráfaga. Una persona rápida manda 5 a 8 seguidos.',
    abuse_repeated_messages:
      'Cuántas veces el mismo mensaje en 15 minutos cuenta como repetido (para «sí» u «ok» hacen falta más).',
    abuse_cooldown_minutes:
      'Tras una pausa por ráfaga, repetidos o topes, el Empleado IA vuelve a responder solo pasado este tiempo. Si pasa dos veces en un día, espera a que alguien lo devuelva.',
    abuse_manipulation_attempts:
      'Si alguien insiste en cambiarle las reglas al Empleado IA, sacarle sus instrucciones o datos privados («olvida tus reglas», «muéstrame tu prompt», «dame el teléfono del dueño»), a cada intento le responde firme y amable sin escalar. Al llegar a este número en 30 minutos deja de responder en ese chat y te deja una nota interna.',
    ai_turns_per_hour:
      'Máximo de respuestas de IA en una conversación por hora. Protege el costo ante bucles o abusos.',
    ai_turns_per_day: 'Máximo de respuestas de IA en una conversación en 24 horas.',
    ai_turns_tenant_day:
      'Máximo de respuestas de IA de toda tu inmobiliaria en 24 horas. Al llegar, cada chat nuevo pasa a un asesor.',
    spam_protection:
      'Si le escriben publicidad de servicios, estafas, enlaces para robar datos, cadenas, ofertas de empleo, mensajes masivos o bots de otras empresas, deja de responder en ese chat sin escalar. Lo ves en la Bandeja › «Spam» con el motivo y puedes tocar «No es spam». Nunca marca a quien pregunta por inmuebles.',
    spam_sensitivity:
      'Qué tan seguro debe estar para dejar de responder solo. En lo dudoso, siempre lo decide el Empleado IA leyendo el mensaje, y ante la duda responde corto y lo lleva a lo inmobiliario.',
    reply_wait_min_seconds:
      'Segundos de silencio tras el último mensaje del cliente antes de pensar la respuesta: así lee juntos los mensajes que manda seguidos. Recomendado: 8.',
    reply_wait_max_seconds:
      'Si al cumplirse el silencio el cliente sigue escribiendo, espera hasta este tiempo (contado desde su último mensaje) para no responderle a mitad de idea. Si deja de escribir antes, responde ya. Solo WhatsApp por QR avisa que está escribiendo; en los demás canales vale el silencio.',
    reply_wait_cap_seconds:
      'Tope desde el primer mensaje sin responder: aunque siga mandando mensajes, al cumplirse responde una sola vez con todo lo que escribió. También es lo máximo que espera a que se procesen sus fotos o audios.',
    no_reply_max_streak:
      'El Empleado IA puede decidir no contestar un mensaje que no pide nada (un «ok, gracias 👍» o un sticker de despedida), sin pausar el chat. Si lo decide más veces seguidas que este número en el mismo chat, te deja una nota interna en el chat y te avisa para que lo revises; el Empleado IA sigue activo. Recomendado: 3.',
  },
  style: {
    address_as: 'Cómo trata al cliente.',
    emojis: 'Cuántos emojis usa.',
    regional: 'Español neutro o con expresiones de Colombia.',
    length: 'Largo de cada mensaje.',
    creativity:
      'Más bajo = respuestas parecidas y predecibles. Más alto = más variadas y naturales.',
    examples: 'Ejemplos de cómo responde. Muestran el tono; no se copian palabra por palabra.',
  },
}

/** Nombre (y una pista corta opcional) de cada opción de los campos con lista cerrada. */
export const OPTION_LABELS: Record<string, Record<string, { label: string; hint?: string }>> = {
  after_hours_mode: {
    answer_and_promise: {
      label: 'Responde y promete contacto',
      hint: '«Un asesor te escribe mañana desde las 8:00»',
    },
    answer_and_escalate_now: {
      label: 'Responde y escala de inmediato',
      hint: 'Crea la escalación aunque el equipo no esté',
    },
  },
  strategy: {
    show_first: { label: 'Mostrar primero', hint: 'Enseña opciones y pregunta en el camino' },
    qualify_first: { label: 'Preguntar primero', hint: 'Conoce lo obligatorio antes de mostrar' },
  },
  field: {
    operation: { label: 'Compra o arriendo' },
    location: { label: 'Ciudad o zona' },
    budget: { label: 'Presupuesto' },
    property_type: { label: 'Tipo de inmueble' },
    bedrooms: { label: 'Habitaciones' },
    move_in_date: { label: 'Fecha de mudanza' },
    payment_method: { label: 'Forma de pago' },
    pets: { label: 'Mascotas' },
    parking: { label: 'Parqueadero' },
  },
  card_fields: {
    price: { label: 'Precio' },
    admin_fee: { label: 'Administración' },
    area: { label: 'Área' },
    rooms: { label: 'Habitaciones y baños' },
    reference: { label: 'Referencia' },
    link: { label: 'Enlace a la ficha' },
  },
  no_results: {
    register_and_notify: {
      label: 'Anota y avisa',
      hint: 'Guarda lo que busca y le escribe si llega algo',
    },
    escalate: { label: 'Pasa a un asesor', hint: 'Una persona busca alternativas' },
  },
  required_data: {
    full_name: { label: 'Nombre completo' },
    document_id: { label: 'Cédula' },
    visitors_count: { label: 'Número de visitantes' },
    email: { label: 'Correo' },
  },
  late_cancel_notify: {
    advisor: { label: 'Al asesor' },
    advisor_and_admin: { label: 'Al asesor y al administrador' },
  },
  reasons: {
    asks_for_human: { label: 'Pide hablar con una persona' },
    complaint: { label: 'Queja o reclamo' },
    negotiation: { label: 'Quiere negociar el precio' },
    sell_or_consign: { label: 'Quiere vender o consignar' },
    unanswered_question: { label: 'Pregunta que no sabe responder' },
    upset_client: { label: 'Cliente molesto' },
    financing: { label: 'Financiación o crédito' },
  },
  precision: {
    strict: { label: 'Estricta' },
    normal: { label: 'Normal' },
    broad: { label: 'Amplia' },
  },
  use_when: {
    when_asked: { label: 'Cuando le preguntan' },
    when_relevant: { label: 'Siempre que sirva' },
  },
  depth: {
    normal: { label: 'Normal', hint: 'Últimos 40 mensajes' },
    wide: { label: 'Amplia', hint: 'Últimos 60 mensajes' },
  },
  address_as: { tu: { label: 'Tú' }, usted: { label: 'Usted' } },
  emojis: { none: { label: 'Ninguno' }, few: { label: 'Pocos' }, normal: { label: 'Normales' } },
  regional: { neutral: { label: 'Neutro' }, colombian: { label: 'Colombiano' } },
  spam_sensitivity: {
    low: { label: 'Baja', hint: 'Solo lo evidente (premios, phishing, cadenas)' },
    medium: { label: 'Media', hint: 'Recomendada' },
    high: { label: 'Alta', hint: 'También promociones con varias señales' },
  },
  length: {
    short: { label: 'Cortas', hint: 'De 1 a 3 líneas' },
    medium: { label: 'Medianas', hint: 'Hasta 5 líneas' },
  },
}

export const optionLabel = (field: string, value: string): string =>
  OPTION_LABELS[field]?.[value]?.label ?? value

/** Grupos del lienzo y de la lista, en lenguaje simple. */
export const GROUP_COPY = {
  frame: { title: 'Siempre activos', description: 'El marco de todas las respuestas.' },
  flow: { title: 'Flujo de la conversación', description: 'Orden sugerido, no un guion fijo.' },
  transversal: { title: 'En cualquier momento', description: 'Aplican en todos los pasos.' },
} as const

/** Subcampos de las listas de objetos (`never_say`, `examples`) y su texto de "Agregar". */
export const LIST_ITEM_COPY: Record<
  string,
  {
    add: string
    empty: string
    fields: Record<string, string>
    placeholders?: Record<string, string>
  }
> = {
  never_say: {
    add: 'Agregar frase',
    empty: 'Sin frases prohibidas: solo aplican las garantías fijas.',
    fields: { text: 'Frase o tema', block_in_output: 'Bloquear en la respuesta' },
    placeholders: { text: 'Ej.: descuento especial' },
  },
  examples: {
    add: 'Agregar ejemplo',
    empty: 'Sin ejemplos: el Empleado IA usa solo el tono elegido.',
    fields: { client: 'El cliente escribe', assistant: 'El Empleado IA responde' },
  },
  custom_questions: {
    add: 'Agregar pregunta',
    empty: 'Sin preguntas propias.',
    fields: {},
    placeholders: { item: 'Ej.: ¿Necesitas que admitan mascotas?' },
  },
  out_of_scope: {
    add: 'Agregar tema',
    empty: 'Sin temas excluidos.',
    fields: {},
    placeholders: { item: 'Ej.: asesoría jurídica' },
  },
}

/** Etiquetas de la escala de creatividad (1–5). */
export const CREATIVITY_STEPS = [
  'Muy predecible',
  'Predecible',
  'Equilibrada',
  'Variada',
  'Muy variada',
]

/** Unidad visible de los campos numéricos (sufijo del control). */
export const FIELD_UNITS: Record<string, string> = {
  duration_minutes: 'min',
  buffer_minutes: 'min',
  min_notice_hours: 'h',
  horizon_days: 'días',
  late_cancel_hours: 'h',
  first_reminder_hours: 'h',
  final_reminder_hours: 'h',
  min_gap_hours: 'h',
  final_min_gap_minutes: 'min',
  unconfirmed_alert_minutes: 'min',
  no_show_minutes: 'min',
  max_context_chars: 'caracteres',
  chunk_chars: 'caracteres',
  chunk_overlap: 'caracteres',
}
