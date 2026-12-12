import type { Context } from 'hono'
import type { AppDeps, AppEnv } from '../../context'

/*
 * QUIÉN NO SUMA VISITAS EN LA FICHA PÚBLICA (P-1). El contador `view_count` es «visitas de
 * personas interesadas en el portal»: el aviso de Propiedades («N visitas nuevas en el portal») y
 * la ficha del panel lo muestran así. No cuentan:
 *  - bots, rastreadores, generadores de vista previa y clientes HTTP sin navegador (o sin
 *    User-Agent): los buscadores que ejecutan JavaScript (Googlebot, Bingbot) sí llegan a pedir
 *    `POST …/view`;
 *  - el equipo de la inmobiliaria (o un superadministrador) con sesión del panel abierta en el
 *    mismo navegador: revisar cómo se ve su propia ficha no es una visita de un cliente.
 * Lo que el asistente MUESTRA por WhatsApp tampoco pasa por aquí (va a `lead_property_views`).
 */

/**
 * Firmas de User-Agent automáticos (sin distinguir mayúsculas). `bot` exige que no vaya pegado a
 * `cu` (teléfonos CUBOT) y que no siga una letra (`robot` sí es bot: va en la lista aparte).
 */
const BOT_UA = new RegExp(
  [
    '(?<!cu)bot(?![a-z])',
    'robot',
    'crawl',
    'spider',
    'slurp',
    'scrap',
    'preview',
    'facebookexternalhit',
    'facebookcatalog',
    'whatsapp',
    'telegram',
    'slack',
    'discord',
    'embedly',
    'pinterest',
    'skype',
    'headless',
    'lighthouse',
    'pagespeed',
    'gtmetrix',
    'phantomjs',
    'puppeteer',
    'playwright',
    'selenium',
    'python',
    'curl/',
    'wget',
    'httpclient',
    'okhttp',
    'axios',
    'node-fetch',
    'undici',
    'go-http',
    'java/',
    'libwww',
    'feedfetcher',
    'uptime',
    'pingdom',
    'monitor',
  ].join('|'),
  'i',
)

/** ¿El User-Agent es de un programa y no de una persona? (vacío = programa). */
export function isAutomatedUserAgent(ua: string | null | undefined): boolean {
  const value = ua?.trim() ?? ''
  return value === '' || BOT_UA.test(value)
}

/**
 * ¿La petición trae una sesión del panel de ESA inmobiliaria (o de un superadministrador)? Solo
 * se consulta si llega alguna cookie; cualquier fallo al leer la sesión cuenta como visitante
 * anónimo (nunca rompe el contador ni revela nada: la respuesta es 204 en ambos casos).
 */
export async function isTeamVisitor(
  deps: Pick<AppDeps, 'auth'>,
  c: Context<AppEnv>,
  slug: string,
): Promise<boolean> {
  if (!c.req.header('cookie')) return false
  try {
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return false
    const user = session.user as { platformAdmin?: boolean }
    return session.tenant.slug.toLowerCase() === slug || user.platformAdmin === true
  } catch {
    return false
  }
}
