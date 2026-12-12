/*
 * TEXTOS LEGALES (Ley 1581 de 2012 y Decreto 1377 de 2013, compilado en el Decreto 1074 de 2015):
 * fuente ÚNICA de los campos de la empresa que opera la plataforma, de la versión vigente de cada
 * documento y del texto exacto de cada autorización. Sin Zod (lo importan las páginas públicas
 * pre-renderizadas).
 *
 *  - Los datos del operador NO viven en el código: cada instalación los configura con variables de
 *    entorno de la API (`LEGAL_*`, ver `apps/api/.env.example`) y la web los pide a
 *    `GET /public/legal-company`. Mientras falte alguno, las páginas muestran un marcador visible.
 *  - La API guarda, con cada autorización, la versión y la huella SHA-256 del texto aceptado
 *    (`consent_records`): cambiar un texto obliga a subir su versión (lo vigila un test).
 *
 * Los textos son una plantilla de referencia: el operador debe revisarlos con su abogado.
 */

/* ------------------------------------------------------------------------------------------ */
/* Datos del operador (los configura cada instalación; nunca se inventan)                      */
/* ------------------------------------------------------------------------------------------ */

export const LEGAL_COMPANY_FIELDS = [
  'razonSocial',
  'registro',
  'domicilio',
  'ciudad',
  'jurisdiccion',
  'correoDatos',
  'telefono',
] as const
export type LegalCompanyField = (typeof LEGAL_COMPANY_FIELDS)[number]

export type LegalCompany = Readonly<Record<LegalCompanyField, string | null>>

/** Variable de entorno de la API que alimenta cada campo (documentadas en `.env.example`). */
export const LEGAL_COMPANY_ENV: Readonly<Record<LegalCompanyField, string>> = {
  razonSocial: 'LEGAL_COMPANY_NAME',
  registro: 'LEGAL_COMPANY_ID',
  domicilio: 'LEGAL_COMPANY_ADDRESS',
  ciudad: 'LEGAL_COMPANY_CITY',
  jurisdiccion: 'LEGAL_COMPANY_JURISDICTION',
  correoDatos: 'LEGAL_DATA_EMAIL',
  telefono: 'LEGAL_COMPANY_PHONE',
}

/**
 * Valor inicial: ningún dato (`null` = POR COMPLETAR). Los datos reales llegan en ejecución desde
 * la configuración del operador; este valor es el de las páginas pre-renderizadas.
 */
export const LEGAL_COMPANY: LegalCompany = {
  razonSocial: null,
  registro: null,
  domicilio: null,
  ciudad: null,
  jurisdiccion: null,
  correoDatos: null,
  telefono: null,
}

export const LEGAL_COMPANY_LABELS: Readonly<Record<LegalCompanyField, string>> = {
  razonSocial: 'Razón social',
  registro: 'Identificación tributaria (NIT) y registro',
  domicilio: 'Domicilio (dirección)',
  ciudad: 'Ciudad del domicilio',
  jurisdiccion: 'Ciudad de los jueces competentes',
  correoDatos: 'Correo para consultas y reclamos de datos personales',
  telefono: 'Teléfono de atención',
}

/** Configuración legal que la API publica en `GET /public/legal-company`. */
export interface LegalConfig {
  company: LegalCompany
  /** El operador declaró que un abogado revisó los textos (oculta la nota de plantilla). */
  reviewed: boolean
}

export const LEGAL_CONFIG_EMPTY: LegalConfig = { company: LEGAL_COMPANY, reviewed: false }

/** Lee con tolerancia lo que devuelve la API: lo que no sea texto queda por completar. */
export function parseLegalConfig(input: unknown): LegalConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const co = (raw.company && typeof raw.company === 'object' ? raw.company : {}) as Record<
    string,
    unknown
  >
  const company = Object.fromEntries(
    LEGAL_COMPANY_FIELDS.map((f) => [f, typeof co[f] === 'string' ? (co[f] as string) : null]),
  ) as Record<LegalCompanyField, string | null>
  return { company, reviewed: raw.reviewed === true }
}

/** Nombre comercial del producto en los textos legales. */
export const LEGAL_BRAND = 'Bizzgrowth ARM'

/** Nota para quien administra la plataforma (no para el visitante). */
export const LEGAL_TEMPLATE_NOTE =
  'Plantilla de referencia: revísala con tu abogado antes de publicarla.'

/** Días que el cliente tiene para pedir la exportación de sus datos al terminar el servicio. */
export const LEGAL_EXPORT_DAYS = 30

/** Valor del dato o `null` si sigue por completar (cadena vacía = por completar). */
export function legalCompanyValue(
  field: LegalCompanyField,
  company: LegalCompany = LEGAL_COMPANY,
): string | null {
  const v = company[field]?.trim()
  return v ? v : null
}

/** Texto del dato o el marcador visible «[Por completar: …]». */
export function legalCompanyText(
  field: LegalCompanyField,
  company: LegalCompany = LEGAL_COMPANY,
): string {
  return legalCompanyValue(field, company) ?? `[Por completar: ${LEGAL_COMPANY_LABELS[field]}]`
}

/** Campos de la empresa que siguen por completar. */
export function legalCompanyMissing(company: LegalCompany = LEGAL_COMPANY): LegalCompanyField[] {
  return LEGAL_COMPANY_FIELDS.filter((f) => !legalCompanyValue(f, company))
}

/* ------------------------------------------------------------------------------------------ */
/* Documentos públicos (versión vigente)                                                       */
/* ------------------------------------------------------------------------------------------ */

export const LEGAL_DOCUMENT_KEYS = ['terms', 'privacy', 'notice', 'transmission'] as const
export type LegalDocumentKey = (typeof LEGAL_DOCUMENT_KEYS)[number]

export interface LegalDocument {
  /** Ruta pública (pre-renderizada e indexable). */
  path: string
  title: string
  /** Nombre corto para pies de página. */
  shortTitle: string
  /** Versión vigente: se sube con cada cambio de fondo (la evidencia guarda la del momento). */
  version: string
  /** Fecha de la versión vigente (AAAA-MM-DD). */
  updatedAt: string
}

export const LEGAL_DOCUMENTS: Readonly<Record<LegalDocumentKey, LegalDocument>> = {
  privacy: {
    path: '/privacy',
    title: 'Política de tratamiento de datos personales',
    shortTitle: 'Política de datos personales',
    // Empleado IA (Circular Externa 002 de 2024), horarios Ley 2300, conservación y incidentes.
    version: '1.0',
    updatedAt: '2026-12-12',
  },
  notice: {
    path: '/aviso-de-privacidad',
    title: 'Aviso de privacidad',
    shortTitle: 'Aviso de privacidad',
    // Horarios de contacto comercial (Ley 2300 de 2023).
    version: '1.0',
    updatedAt: '2026-12-12',
  },
  terms: {
    path: '/terms',
    title: 'Términos y condiciones de uso',
    shortTitle: 'Términos y condiciones',
    // La versión de los términos es la que remite `panel_account`: al subirla, TODOS los usuarios
    // del panel vuelven a ver la pantalla `/aceptar-terminos` en su próximo inicio de sesión (la
    // evidencia anterior se conserva).
    version: '1.0',
    updatedAt: '2026-12-12',
  },
  transmission: {
    path: '/transmision-de-datos',
    title: 'Contrato de transmisión de datos personales',
    shortTitle: 'Transmisión de datos (inmobiliarias)',
    // Incidentes (15 días hábiles ante la SIC), Ley 2300, indemnidad y prevalencia.
    version: '1.0',
    updatedAt: '2026-12-12',
  },
}

/** Fecha AAAA-MM-DD en texto ("9 de noviembre de 2026"). */
export function legalDateText(isoDate: string): string {
  const months = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ]
  const [y, m, d] = isoDate.split('-').map(Number)
  return `${d} de ${months[(m ?? 1) - 1]} de ${y}`
}

/* ------------------------------------------------------------------------------------------ */
/* Autorizaciones: finalidad, canal y texto exacto de cada una                                 */
/* ------------------------------------------------------------------------------------------ */

/**
 * Finalidad de la autorización (dónde se otorgó):
 *  - `portal_interest` / `portal_visit` / `portal_contact`: HISTÓRICAS. Los formularios públicos
 *    «Quiero que me contacten», «Solicitar visita» (ficha) y «Déjanos tus datos»
 *    se retiraron: ya no se recogen, pero la evidencia guardada (versión y
 *    huella del texto) sigue siendo la prueba de esas autorizaciones (Ley 1581 art. 9; Decreto 1377
 *    art. 8), así que sus textos exactos se conservan aquí;
 *  - `partner_request`: "Publica con nosotros" (responsable: la plataforma);
 *  - `panel_account`: activar la cuenta del panel desde la invitación (responsable: la plataforma);
 *  - `messaging_notice`: aviso del asistente al iniciar la conversación por WhatsApp, Instagram o
 *    Messenger (autorización por conducta inequívoca, art. 7 Decreto 1377 de 2013);
 *  - `manual_entry`: quien registra un cliente a mano en el panel o por la API declara que
 *    la inmobiliaria tiene su autorización (obtenida fuera de la plataforma);
 *  - `revocation`: el titular REVOCÓ la autorización (por chat o registrada en el panel);
 *    el texto es la confirmación que recibe;
 *  - `data_suppression`: se suprimieron sus datos (queda solo esta prueba, sin datos).
 */
export const CONSENT_PURPOSES = [
  'portal_interest',
  'portal_visit',
  'portal_contact',
  'partner_request',
  'panel_account',
  'messaging_notice',
  'manual_entry',
  'revocation',
  'data_suppression',
] as const
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number]

/** Qué significa cada registro: autorización otorgada, revocada o datos suprimidos. */
export const CONSENT_EVENTS = ['granted', 'revoked', 'suppressed'] as const
export type ConsentEvent = (typeof CONSENT_EVENTS)[number]

export const CONSENT_PURPOSE_EVENT: Readonly<Record<ConsentPurpose, ConsentEvent>> = {
  portal_interest: 'granted',
  portal_visit: 'granted',
  portal_contact: 'granted',
  partner_request: 'granted',
  panel_account: 'granted',
  messaging_notice: 'granted',
  manual_entry: 'granted',
  revocation: 'revoked',
  data_suppression: 'suppressed',
}

/**
 * Canal por el que se otorgó: `web` = formularios del portal; `panel` / `api` / `import` =
 * declaración de quien registró al cliente (`import` = importación masiva); los de
 * mensajería, en la conversación.
 */
export const CONSENT_CHANNELS = [
  'web',
  'whatsapp',
  'instagram',
  'messenger',
  'panel',
  'api',
  // importación masiva (declaración del usuario que importó, una evidencia por lead).
  'import',
] as const
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number]

/** A quién se refiere la autorización (referencia, sin copiar sus datos). */
export const CONSENT_SUBJECT_TYPES = ['lead', 'user', 'partner_request'] as const
export type ConsentSubjectType = (typeof CONSENT_SUBJECT_TYPES)[number]

export interface ConsentText {
  /** Identificador estable de la versión del texto (se guarda con la evidencia). */
  version: string
  /** Documento que la autorización remite (su versión vigente se guarda también). */
  document: LegalDocumentKey
  /** Texto exacto mostrado (con `{inmobiliaria}` / `{enlace}` donde aplique). */
  text: string
}

/**
 * Texto EXACTO de cada autorización. Cambiar un texto = nueva versión (`…/2`): la evidencia
 * guarda versión + SHA-256, y un test de contracts compara la huella de cada versión.
 */
export const CONSENT_TEXTS: Readonly<Record<ConsentPurpose, ConsentText>> = {
  portal_interest: {
    version: 'portal-contacto/1',
    document: 'privacy',
    text: 'Autorizo a la inmobiliaria que publica este inmueble, como responsable, a tratar mis datos (nombre, celular, correo y mensaje) para contactarme sobre este u otros inmuebles similares, también por WhatsApp y con apoyo de un asistente automático, según la política de datos personales y el aviso de privacidad. Sé que puedo conocer, actualizar, rectificar y suprimir mis datos y revocar esta autorización.',
  },
  portal_visit: {
    version: 'portal-visita/1',
    document: 'privacy',
    text: 'Autorizo a la inmobiliaria que publica este inmueble, como responsable, a tratar mis datos (nombre, celular, correo, mensaje y preferencia de visita) para coordinar la visita y contactarme sobre este u otros inmuebles similares, también por WhatsApp y con apoyo de un asistente automático, según la política de datos personales y el aviso de privacidad. Sé que puedo conocer, actualizar, rectificar y suprimir mis datos y revocar esta autorización.',
  },
  portal_contact: {
    version: 'portal-contacto-general/2',
    document: 'privacy',
    text: 'Autorizo al operador de la plataforma, como responsable, a tratar mis datos (nombre, celular, correo y mensaje) para responder mi solicitud y contactarme sobre sus proyectos, servicios e inmuebles, también por WhatsApp y con apoyo de un asistente automático, según la política de datos personales y el aviso de privacidad. Sé que puedo conocer, actualizar, rectificar y suprimir mis datos y revocar esta autorización.',
  },
  partner_request: {
    version: 'publica-solicitud/3',
    document: 'privacy',
    text: 'Autorizo al operador de la plataforma, como responsable, a tratar los datos de esta solicitud (mi nombre, cargo, correo y celular, y los datos de la inmobiliaria) para evaluarla y contactarme sobre el servicio, según la política de datos personales. Sé que puedo conocer, actualizar, rectificar y suprimir mis datos y revocar esta autorización.',
  },
  panel_account: {
    version: 'panel-cuenta/3',
    document: 'terms',
    text: 'Acepto los términos y condiciones de uso y autorizo al operador de la plataforma, como responsable, a tratar mis datos de usuario (nombre, correo, celular, rol y registros de acceso y seguridad) para crear y proteger mi cuenta y prestar el servicio, según la política de datos personales. Sé que puedo conocer, actualizar, rectificar y suprimir mis datos y revocar esta autorización.',
  },
  // Una línea con lo mínimo
  // de la Ley 1581 (responsable, IA, finalidad, conducta que autoriza) y los derechos en el enlace
  // (Decreto 1377 art. 14-15). La /1 queda en la prueba de huellas (lo que aceptaron antes).
  messaging_notice: {
    version: 'asistente-aviso/2',
    document: 'notice',
    text: 'Hola 👋 Te atiende el asistente virtual de {inmobiliaria}. Si sigues escribiendo, autorizas el uso de tus datos para atenderte. Privacidad y tus derechos: {enlace}',
  },
  manual_entry: {
    version: 'panel-registro/1',
    document: 'transmission',
    text: 'Declaro que la inmobiliaria, como responsable, obtuvo de este titular su autorización previa, expresa e informada para tratar sus datos personales con las finalidades de su política de tratamiento, que conserva esa autorización y que puede entregar su prueba si el titular o la Superintendencia de Industria y Comercio la piden (Ley 1581 de 2012, art. 9; Decreto 1377 de 2013, art. 8).',
  },
  revocation: {
    version: 'revocatoria/1',
    document: 'notice',
    text: 'Recibimos tu solicitud. {inmobiliaria} dejará de escribirte por este medio y el asistente automático ya no usará tus mensajes. Una persona del equipo tramitará tu solicitud (revocar la autorización o suprimir tus datos) dentro de los plazos de la Ley 1581 de 2012: hasta 15 días hábiles. Si necesitas algo más, puedes escribir aquí y lo leerá una persona.',
  },
  data_suppression: {
    version: 'supresion/1',
    document: 'privacy',
    text: 'Se suprimieron los datos personales de este titular a solicitud suya o por decisión de la inmobiliaria responsable: sus datos de contacto, conversaciones, mensajes, archivos, citas, escalaciones, notas y la memoria del asistente. Se conserva solo la prueba de sus autorizaciones y de esta supresión, sin datos personales, y el contacto queda excluido con una huella irreversible para no volver a escribirle.',
  },
}

/** Versiones ya publicadas de cada texto (para aceptar una versión anterior en caché). */
export const CONSENT_VERSIONS: readonly string[] = Object.values(CONSENT_TEXTS).map(
  (t) => t.version,
)

/** Confirmación de la revocatoria que recibe el titular por el chat. */
export function revocationConfirmationText(tenantName: string): string {
  return CONSENT_TEXTS.revocation.text.replaceAll('{inmobiliaria}', tenantName)
}

/** Texto del aviso del asistente con el nombre de la inmobiliaria y el enlace. */
export function messagingNoticeText(tenantName: string, link: string): string {
  return CONSENT_TEXTS.messaging_notice.text
    .replaceAll('{inmobiliaria}', tenantName)
    .replace('{enlace}', link)
}
