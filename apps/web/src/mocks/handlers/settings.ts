import {
  generateBotPromptSchema,
  type ImageCrop,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  imageCropSchema,
  LOGO_MAX_BYTES,
  type Tenant,
  tenantUpdateSchema,
  WHATSAPP_RECEPTION_DEFAULTS,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, json, MOCK_TENANT_ID, requireAdmin, v1 } from './shared-b'

/** Tenant de demostración (Medellín, COP, America/Bogota). */
let tenant: Tenant = {
  id: MOCK_TENANT_ID,
  name: 'Inmobiliaria Demo',
  slug: 'demo',
  logoUrl: null,
  logoSourceUrl: null,
  logoCrop: null,
  plan: 'esencial',
  botPrompt: [
    'Eres Sofía, la asesora virtual de Inmobiliaria Demo en Medellín.',
    'Atiendes por WhatsApp a personas que buscan comprar o arrendar vivienda en el Valle de Aburrá',
    '(El Poblado, Laureles, Envigado, Sabaneta, Belén y Bello).',
    '',
    'Tono: cálido, cercano y profesional. Tuteas al cliente y usas frases cortas.',
    'Siempre: pregunta presupuesto, zona, número de habitaciones y si es compra o arriendo.',
    'Ofrece máximo 3 inmuebles por mensaje con su código (PROP-00012) y el canon o precio.',
    'Agenda visitas solo en el horario del asesor y confirma fecha y hora.',
    'Nunca: prometas descuentos, inventes inmuebles ni compartas datos de propietarios.',
    'Si el cliente pide hablar con una persona o se molesta, escala la conversación.',
  ].join('\n'),
  settings: {
    bot_enabled: true,
    bot_greeting:
      '¡Hola! 👋 Soy Sofía, la asesora virtual de Inmobiliaria Demo. ¿Buscas comprar o arrendar? Cuéntame qué zona te interesa y te muestro opciones.',
    working_hours: { start: '08:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] },
    escalation_timeout_minutes: 30,
    default_currency: 'COP',
    country: 'CO',
    timezone: 'America/Bogota',
    locale: 'es-CO',
    notifications: {
      email_on_escalation: true,
      email_on_appointment: true,
      notify_phone: null,
      staff_texts: {},
    },
    mfa_required_for: 'none',
    inbox: { ...INBOX_MEDIA_SETTINGS_DEFAULTS },
    whatsapp_reception: { ...WHATSAPP_RECEPTION_DEFAULTS },
  },
  publicSettings: {
    catalog_enabled: true,
    whatsapp_contact: '+573001234567',
    contact_phone: null,
    whatsapp_message: null,
    city: 'Medellín',
    headline: 'Encuentra tu próximo hogar en el Valle de Aburrá',
    description:
      'Más de 15 años ayudando a familias de Medellín a comprar y arrendar vivienda con acompañamiento total.',
    primary_color: null,
    show_prices: true,
    ai_edited_notice: false,
    contact_email: 'contacto@demo.co',
    address: 'Cra. 43A #1-50, El Poblado, Medellín',
    social: {},
  },
  publicCatalogUrl: `${typeof location === 'undefined' ? 'http://localhost:5180' : location.origin}/p/demo`,
  createdAt: daysAgo(210),
  updatedAt: daysAgo(3),
}

/** Refleja el nombre/logo en el mock de auth para que la sesión (barra lateral) se actualice. */
function syncAuthTenant() {
  try {
    const raw = localStorage.getItem('inmo-mock-db-v2')
    if (!raw) return
    const db = JSON.parse(raw) as {
      tenants: { id: string; name: string; logoUrl?: string | null }[]
    }
    const t = db.tenants.find((x) => x.id === MOCK_TENANT_ID)
    if (t) {
      t.name = tenant.name
      t.logoUrl = tenant.logoUrl
    }
    localStorage.setItem('inmo-mock-db-v2', JSON.stringify(db))
  } catch {
    // sin persistencia
  }
}

export const getMockTenant = () => tenant

/** Campos del editor de imagen (`source` + `crop`); null si el encuadre no es válido. */
export function readEditorFields(
  form: FormData,
): { source: File | null; crop: ImageCrop | null } | null {
  const source = form.get('source')
  const raw = form.get('crop')
  let crop: ImageCrop | null = null
  if (typeof raw === 'string' && raw) {
    try {
      const parsed = imageCropSchema.safeParse(JSON.parse(raw))
      if (!parsed.success) return null
      crop = parsed.data
    } catch {
      return null
    }
  }
  return { source: source instanceof File ? source : null, crop }
}

export const toDataUrl = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return `data:${file.type};base64,${btoa(bin)}`
}

const GENERATED_PROMPT = (text: string) =>
  [
    `Eres el asesor virtual de ${tenant.name}. Hablas en español de Colombia, con calidez y precisión.`,
    '',
    'Contexto del negocio (según la inmobiliaria):',
    text.trim(),
    '',
    'Tu objetivo:',
    '1. Entender qué busca el cliente: compra o arriendo, zona, presupuesto, habitaciones y fecha.',
    '2. Recomendar como máximo 3 inmuebles disponibles, con código, precio o canon y un dato clave.',
    '3. Agendar visitas dentro del horario de atención y confirmar los datos del cliente.',
    '',
    'Reglas:',
    '- Responde en mensajes cortos (máximo 4 líneas) y con un solo emoji cuando aporte.',
    '- No inventes información: si no sabes algo, dilo y ofrece que un asesor lo confirme.',
    '- No negocies precios ni prometas descuentos; escala la conversación a una persona.',
    '- Nunca compartas datos personales de propietarios ni de otros clientes.',
    '- Si el cliente se molesta o pide hablar con alguien, escala de inmediato.',
  ].join('\n')

export const settingsHandlers: HttpHandler[] = [
  http.get(v1('/tenant'), async () => {
    await delay(220)
    return json(tenant)
  }),

  http.patch(v1('/tenant'), async ({ request }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = tenantUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    tenant = {
      ...tenant,
      name: input.name ?? tenant.name,
      slug: input.slug ?? tenant.slug,
      logoUrl: input.logoUrl === undefined ? tenant.logoUrl : input.logoUrl,
      // `botPrompt` y `settings.bot_greeting` se rechazan (se editan en /asistente).
      settings: {
        ...tenant.settings,
        ...input.settings,
        working_hours: { ...tenant.settings.working_hours, ...input.settings?.working_hours },
        notifications: { ...tenant.settings.notifications, ...input.settings?.notifications },
        inbox: { ...tenant.settings.inbox, ...input.settings?.inbox },
        whatsapp_reception: {
          ...tenant.settings.whatsapp_reception,
          ...input.settings?.whatsapp_reception,
        },
      },
      publicSettings: {
        ...tenant.publicSettings,
        ...input.publicSettings,
        social: { ...tenant.publicSettings.social, ...input.publicSettings?.social },
      },
      updatedAt: new Date().toISOString(),
    }
    syncAuthTenant()
    return json(tenant)
  }),

  http.post(v1('/tenant/logo'), async ({ request }) => {
    await delay(700)
    const denied = requireAdmin()
    if (denied) return denied
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return apiError(400, 'VALIDATION_ERROR', 'Falta el archivo')
    if (file.size > LOGO_MAX_BYTES) {
      return apiError(413, 'PAYLOAD_TOO_LARGE', 'El logo supera el máximo de 2 MB')
    }
    const edited = readEditorFields(form)
    if (!edited) return apiError(400, 'VALIDATION_ERROR', 'Encuadre no válido')
    const logoUrl = await toDataUrl(file)
    const logoSourceUrl = edited.source
      ? await toDataUrl(edited.source)
      : edited.crop
        ? tenant.logoSourceUrl
        : logoUrl
    tenant = {
      ...tenant,
      logoUrl,
      logoSourceUrl,
      logoCrop: edited.crop,
      updatedAt: new Date().toISOString(),
    }
    syncAuthTenant()
    return json({ logoUrl, logoSourceUrl, logoCrop: edited.crop })
  }),

  http.delete(v1('/tenant/logo'), async () => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    tenant = {
      ...tenant,
      logoUrl: null,
      logoSourceUrl: null,
      logoCrop: null,
      updatedAt: new Date().toISOString(),
    }
    syncAuthTenant()
    return json(tenant)
  }),

  http.post(v1('/tenant/bot-prompt/generate'), async ({ request }) => {
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = generateBotPromptSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    await delay(1800)
    // Demostración del estado "IA no configurada": escribe "sin ia" en la descripción.
    if (/sin ia/i.test(parsed.data.text)) {
      return apiError(503, 'INTEGRATION_NOT_CONFIGURED', 'El servicio de IA no está configurado')
    }
    return json({ botPrompt: GENERATED_PROMPT(parsed.data.text) })
  }),
]
