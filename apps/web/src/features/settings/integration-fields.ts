import { type IntegrationKind, SMTP_ALLOWED_PORTS } from '@inmobiliaria/contracts'
import {
  Boxes,
  Building2,
  CreditCard,
  type LucideIcon,
  Mail,
  Mic,
  NotebookText,
  Phone,
} from 'lucide-react'
import { notionIdFrom } from './integration-presets'

/*
 * Campos de cada conector de Conectores › Integraciones, con el criterio "mínimos datos":
 * lo que tiene un valor por defecto sensato va en «Opciones avanzadas» (cerrado), lo opcional
 * se marca como tal y cada grupo dice en lenguaje simple dónde conseguir el dato. Las claves son
 * las del contrato (`integrationSchemas` de contracts); el panel solo envía esas.
 */

export type ConfigField = {
  /** Clave en `config`; con punto, anidada (`defaults.id_city` → `config.defaults.id_city`). */
  key: string
  label: string
  type: 'text' | 'number' | 'boolean' | 'url' | 'choice'
  placeholder?: string
  description?: string
  defaultValue?: string | number | boolean
  /** `choice`: opciones (botones). */
  options?: readonly { value: number | string; label: string }[]
  /** Va dentro de «Opciones avanzadas» (tiene un valor por defecto que casi nadie cambia). */
  advanced?: boolean
  optional?: boolean
  /** Limpia lo pegado (p. ej. el enlace completo de una base de Notion → su id). */
  normalize?: (value: string) => string
}

export type SecretField = {
  key: string
  label: string
  description?: string
  optional?: boolean
}

/** Dónde conseguir los datos (enlace oficial del proveedor). */
export type IntegrationHelp = { text: string; href?: string; linkLabel?: string }

export type IntegrationMeta = {
  icon: LucideIcon
  description: string
  /** Qué datos salen hacia el tercero (se muestra en la tarjeta y en el panel lateral). */
  note?: string
  help?: IntegrationHelp
  config: ConfigField[]
  secrets: SecretField[]
  /** Ajusta la configuración antes de validar (valores que se deducen de otros). */
  derive?: (config: Record<string, unknown>) => Record<string, unknown>
}

const PORT_LABELS: Record<number, string> = { 465: '465 (SSL)' }

export const INTEGRATION_FIELDS: Record<IntegrationKind, IntegrationMeta> = {
  stripe: {
    icon: CreditCard,
    description: 'Cobros de la suscripción y portal de facturación.',
    help: {
      text: 'Las claves están en el panel de Stripe, sección Desarrolladores › Claves de API.',
      href: 'https://dashboard.stripe.com/apikeys',
      linkLabel: 'Abrir Stripe',
    },
    config: [
      {
        key: 'publishable_key',
        label: 'Clave publicable',
        type: 'text',
        placeholder: 'pk_live_…',
        optional: true,
      },
    ],
    secrets: [
      {
        key: 'secret_key',
        label: 'Clave secreta',
        description: 'Empieza por sk_live_ o sk_test_.',
      },
      {
        key: 'webhook_secret',
        label: 'Secreto del webhook',
        description: 'Empieza por whsec_.',
        optional: true,
      },
    ],
  },
  email: {
    icon: Mail,
    description:
      'Envía desde tu propio correo las invitaciones, los cambios de contraseña y los avisos de escalaciones y citas.',
    help: {
      text: 'Elige tu proveedor y solo escribe tu correo y su contraseña. Con Gmail o Microsoft 365 usa una «contraseña de aplicación» (la normal no funciona).',
    },
    config: [
      {
        key: 'host',
        label: 'Servidor SMTP',
        type: 'text',
        placeholder: 'smtp.tudominio.co',
        description:
          'Dominio público de tu proveedor de correo. No se aceptan direcciones privadas ni nombres de red interna.',
      },
      {
        key: 'port',
        label: 'Puerto',
        type: 'choice',
        defaultValue: 587,
        options: SMTP_ALLOWED_PORTS.map((p) => ({ value: p, label: PORT_LABELS[p] ?? String(p) }))
          .slice()
          .sort((a, b) => (a.value === 587 ? -1 : b.value === 587 ? 1 : 0)),
        description:
          'Usa 587 salvo que tu proveedor indique otro. El 465 cifra la conexión desde el inicio (SSL); los demás, con STARTTLS.',
      },
      {
        key: 'user',
        label: 'Usuario (tu correo)',
        type: 'text',
        placeholder: 'notificaciones@tudominio.co',
      },
      {
        key: 'from',
        label: 'Remitente',
        type: 'text',
        placeholder: 'Inmobiliaria <notificaciones@tudominio.co>',
        optional: true,
        description: 'Cómo verán el remitente tus clientes. Vacío: se usa el usuario.',
      },
    ],
    secrets: [{ key: 'pass', label: 'Contraseña SMTP' }],
    derive: (c) => {
      const port = typeof c.port === 'number' ? c.port : 587
      const user = typeof c.user === 'string' ? c.user : ''
      return {
        ...c,
        // TLS directo solo en 465 (en 587/2525/25 el servidor sube a TLS con STARTTLS).
        secure: port === 465,
        ...(c.from === undefined && user.includes('@') ? { from: user } : {}),
      }
    },
  },
  elevenlabs: {
    icon: Mic,
    description:
      'Voz del Empleado IA: responde con notas de voz naturales (acento colombiano) con tu propia cuenta de ElevenLabs.',
    note: 'Solo sale hacia ElevenLabs el texto de la respuesta que se va a decir en voz alta (nunca listas, enlaces, precios ni datos de cita). Los créditos se descuentan de tu cuenta.',
    help: {
      text: 'En ElevenLabs entra a Developers › API Keys › Create API Key. Dale acceso a «Text to Speech», a leer «Voices» y a leer «User» (para ver tu saldo). Pega aquí la clave.',
      href: 'https://elevenlabs.io/app/settings/api-keys',
      linkLabel: 'Abrir las claves de ElevenLabs',
    },
    config: [],
    secrets: [{ key: 'api_key', label: 'Clave de API de ElevenLabs' }],
  },
  meta_app: {
    icon: Boxes,
    description: 'App de Meta para la API oficial de WhatsApp (firma de webhooks).',
    help: {
      text: 'En Meta for Developers, abre tu app › Configuración › Básica: ahí están el identificador y la clave secreta.',
      href: 'https://developers.facebook.com/apps',
      linkLabel: 'Abrir Meta for Developers',
    },
    config: [
      { key: 'app_id', label: 'Identificador de la app (App ID)', type: 'text' },
      {
        key: 'graph_version',
        label: 'Versión de Graph API',
        type: 'text',
        defaultValue: 'v23.0',
        advanced: true,
      },
    ],
    secrets: [{ key: 'app_secret', label: 'Clave secreta de la app' }],
  },
  twilio: {
    icon: Phone,
    description: 'Cuenta de Twilio para enviar WhatsApp desde números aprobados.',
    help: {
      text: 'Los dos datos están en la portada de la consola de Twilio (Account Info).',
      href: 'https://console.twilio.com',
      linkLabel: 'Abrir Twilio',
    },
    config: [{ key: 'account_sid', label: 'Account SID', type: 'text', placeholder: 'AC…' }],
    secrets: [{ key: 'auth_token', label: 'Auth token' }],
  },
  wasi: {
    icon: Building2,
    description:
      'Publica en tu cuenta de Wasi las propiedades activas y aprobadas que ya muestra el portal (con fotos y ubicación aproximada), las actualiza al editarlas y las retira cuando dejan de estar activas.',
    note: 'A Wasi solo va lo público de cada propiedad: nunca datos del propietario ni la ubicación exacta.',
    help: {
      text: 'El ID de compañía y el token los da Wasi para su API (en tu cuenta o con su soporte). Los IDs de país, región y ciudad son los de los catálogos de Wasi.',
      href: 'https://api.wasi.co/guide/es/',
      linkLabel: 'Guía de la API de Wasi',
    },
    config: [
      { key: 'id_company', label: 'ID de compañía', type: 'text' },
      {
        key: 'default_city',
        label: 'Ciudad de tus inmuebles',
        type: 'text',
        placeholder: 'Medellín',
        description:
          'La región y la ciudad de Wasi de abajo se usan para las propiedades de esta ciudad. Las de otras ciudades quedan con error hasta configurarlas.',
      },
      { key: 'defaults.id_country', label: 'ID de país en Wasi', type: 'number' },
      { key: 'defaults.id_region', label: 'ID de región en Wasi', type: 'number' },
      { key: 'defaults.id_city', label: 'ID de ciudad en Wasi', type: 'number' },
      {
        key: 'defaults.id_currency',
        label: 'ID de moneda en Wasi',
        type: 'number',
        advanced: true,
        optional: true,
      },
      {
        key: 'api_url',
        label: 'URL de la API',
        type: 'url',
        defaultValue: 'https://api.wasi.co/v1',
        advanced: true,
      },
    ],
    secrets: [{ key: 'token', label: 'Token de Wasi' }],
  },
  notion: {
    icon: NotebookText,
    description:
      'Mantiene en tu Notion la base «Propiedades» (todas, con su estado) relacionada con la base «Propietarios»: crea la página al crear la propiedad, la actualiza al editarla y la archiva al borrarla.',
    note: 'Envía a tu Notion el nombre, el teléfono y el correo de los propietarios: es una transmisión de datos personales a un tercero que eliges tú.',
    help: {
      text: 'Crea una integración interna en Notion y copia su token. Luego, en cada base, ⋯ › Conexiones › agrega la integración y pega aquí el enlace de la base.',
      href: 'https://www.notion.so/profile/integrations',
      linkLabel: 'Abrir integraciones de Notion',
    },
    config: [
      {
        key: 'database_id',
        label: 'ID de la base «Propiedades»',
        type: 'text',
        placeholder: 'Pega el enlace o el ID de la base',
        normalize: notionIdFrom,
      },
      {
        key: 'owners_database_id',
        label: 'ID de la base «Propietarios»',
        type: 'text',
        placeholder: 'Pega el enlace o el ID de la base',
        normalize: notionIdFrom,
      },
      {
        key: 'relation_property',
        label: 'Columna de relación con el propietario',
        type: 'text',
        placeholder: 'Propietario',
        advanced: true,
        optional: true,
        description:
          'Columnas por defecto: Nombre, Código, Estado, Operación, Tipo, Precio, Ciudad, Zona, Dirección, Habitaciones, Baños, Área m² y Wasi.',
      },
    ],
    secrets: [{ key: 'token', label: 'Token de integración' }],
  },
}

/** Orden de las tarjetas: correo primero. */
export const INTEGRATION_ORDER: IntegrationKind[] = [
  'email',
  'stripe',
  'meta_app',
  'elevenlabs',
  'twilio',
  'wasi',
  'notion',
]
