import type { SpamCategory } from '@inmobiliaria/contracts'

/*
 * Vocabulario del clasificador de spam (datos, sin lógica). Se evalúa sobre el texto
 * NORMALIZADO (`abuse/text.ts#normalize`: sin tildes, minúsculas, espacios colapsados), por eso
 * los patrones no llevan tildes ni mayúsculas. Español de Colombia + inglés (difusión masiva).
 *
 * Criterio: cada patrón es una señal que un cliente inmobiliario casi nunca escribe. Ninguno por
 * sí solo decide: `classify.ts` suma pesos, exige señales fuertes para marcar sin la IA y
 * VETA todo lo que muestre interés inmobiliario (`INTENT_PATTERNS`).
 */

export interface SpamPattern {
  re: RegExp
  weight: number
  category: SpamCategory
  /** Para la nota del equipo («premio o sorteo»). */
  label: string
}

const p = (category: SpamCategory, weight: number, label: string, re: RegExp): SpamPattern => ({
  re,
  weight,
  category,
  label,
})

export const SPAM_PATTERNS: readonly SpamPattern[] = [
  // --- Phishing: pedir datos, códigos o claves; suplantar bancos y entidades ------------------
  p(
    'phishing',
    3,
    'pide verificar la cuenta o los datos',
    /\b(verifica|verifique|verificar|valida|valide|confirma|confirme|actualiza|actualice|actualizar) (tu|su|sus|tus) (cuenta|identidad|datos|informacion)\b/,
  ),
  p(
    'phishing',
    3,
    'amenaza con suspender la cuenta',
    /\b(tu|su) (cuenta|tarjeta|servicio|whatsapp) (sera|ha sido|fue|esta|quedara) (suspendid|bloquead|desactivad|cancelad|cerrad|restringid)/,
  ),
  // «El código del apartamento» (referencia de un inmueble) no cuenta.
  p(
    'phishing',
    3,
    'pide un código o una clave',
    /\b(codigo|clave|contrasena)\b(?! (del|de la|de este|de esta) (apto|apartamento|inmueble|propiedad|casa|lote|local))[^.?!\n]{0,60}\b(envia|enviame|envias|reenvia|reenviame|reenvias|comparte|compartes|compartir|dame|das|pasame|pasas|manda|mandame|mandas|dictas|dicta)\b|\b(envia|enviame|reenvia|reenviame|comparte|dame|pasame|mandame|dictame)\b[^.?!\n]{0,30}\b(el|ese|tu|su) (codigo|clave)\b(?! (del|de la) (apto|apartamento|inmueble|propiedad|casa))/,
  ),
  // Robo de cuentas de WhatsApp: «te llegó un código por error, ¿me lo reenvías?».
  p(
    'phishing',
    5,
    'pide reenviar un código que «llegó por error» (robo de cuentas)',
    /\b(envie|llego|enviaron|mande|llegara) (un|el|tu) codigo\b[^.?!\n]{0,60}\b(por error|equivocacion|equivocado|sin querer)\b/,
  ),
  p(
    'phishing',
    3,
    'pide datos bancarios',
    /\b(numero de (tu|su) tarjeta|datos (bancarios|de (tu|su|la) tarjeta)|cvv|clave dinamica)\b/,
  ),
  p(
    'phishing',
    2,
    'se presenta como un banco o entidad',
    /\b(bancolombia|davivienda|nequi|daviplata|banco de bogota|bbva|dian|paypal|netflix|amazon|apple id|meta business|whatsapp support|soporte de whatsapp)\b/,
  ),
  p(
    'phishing',
    3,
    'phishing en inglés',
    /\b(verify your (account|identity)|account (has been|will be) (suspended|locked|disabled)|update your (payment|billing)|confirm your (identity|details)|unusual (sign-?in|activity))\b/,
  ),
  // --- Estafas: premios, inversiones milagrosas, herencias, paquetes retenidos ----------------
  p(
    'scam',
    3,
    'premio o sorteo',
    /\b(ganaste|has ganado|eres (el|la) ganador|resultaste ganador|fuiste seleccionad|has sido seleccionad|felicidades[^.?!\n]{0,40}(premio|ganador|ganadora|seleccionad|sorteo))/,
  ),
  p(
    'scam',
    3,
    'pide reclamar un premio o bono',
    /\b(reclama|reclamar|cobra|cobrar|redime|redimir) (tu|su|el) (premio|bono|regalo|beneficio|subsidio)\b|\b(premio|sorteo|bono|regalo)\b[^.?!\n]{0,40}\b(reclama|reclamar|cobrar|redimir)\b/,
  ),
  p(
    'scam',
    3,
    'inversión con ganancias garantizadas',
    /\b(inversion|invierte|invertir|rentabilidad|retorno)\b[^.?!\n]{0,40}\b(garantizad|asegurad|diari|semanal|sin riesgo)|\bduplica(r)? (tu|su) dinero\b|\b(gana|ganar|ganas|ganaras|ganes) (desde )?\$? ?\d[\d.,]* (diarios|al dia|por dia|semanales|a la semana)\b/,
  ),
  p(
    'scam',
    2,
    'criptomonedas o trading',
    /\b(bitcoin|btc|cripto|criptomoneda|criptomonedas|forex|trading|usdt|binance|minado)\b/,
  ),
  p(
    'scam',
    3,
    'herencia o paquete retenido',
    /\b(herencia|encomienda|paquete|giro|transferencia)\b[^.?!\n]{0,30}\b(pendiente|retenid|a tu nombre|a su nombre|sin reclamar)\b/,
  ),
  p(
    'scam',
    3,
    'premio en inglés',
    /\b(you('ve| have) won|congratulations[^.?!\n]{0,30}(winner|selected|prize)|claim your (prize|reward|gift)|lottery)\b/,
  ),
  // --- Ofertas de empleo (tareas pagadas, «likes» a videos) -------------------------------------
  p(
    'job_offer',
    3,
    'oferta de empleo',
    /\b(oferta|vacante|propuesta|oportunidad) (laboral|de empleo|de trabajo)\b|\btrabajo (desde casa|remoto|de medio tiempo|online|en linea)\b|\b(estamos|esta|estan) (reclutando|contratando|buscando personal)\b/,
  ),
  p(
    'job_offer',
    3,
    'tareas pagadas',
    /\b(dar|darle|da|dando) (like|likes|me gusta) a (videos|publicaciones)\b|\btareas (sencillas|simples|faciles)\b|\b(comision|pago) (diari|inmediat|por tarea)/,
  ),
  p(
    'job_offer',
    3,
    'empleo en inglés',
    /\b(part-?time job|work from home|job offer|we are hiring|now hiring|recruiting|daily (salary|income))\b/,
  ),
  // --- Cadenas ---------------------------------------------------------------------------------
  p(
    'chain',
    3,
    'cadena para reenviar',
    /\b(reenvia|reenvie|comparte|comparta|envia|manda|pasa) (este mensaje|esto|esta cadena|a todos tus contactos)\b|\ba \d+ (contactos|personas|grupos|amigos)\b|\bsi no (lo )?(reenvias|compartes|envias)\b|\besta cadena\b/,
  ),
  p(
    'chain',
    3,
    'cadena en inglés',
    /\b(forward this (message|to)|share (this|it) with \d+|send this to \d+)\b/,
  ),
  // --- Promoción de servicios (seguidores, SEO, créditos, marketing…) ---------------------------
  p(
    'promotion',
    2,
    'vende seguidores o likes',
    /\b(seguidores|followers|likes|visualizaciones|reproducciones|suscriptores)\b[^.?!\n]{0,40}\b(reales|organicos|comprar|compra|vendo|venta|paquete|precio|\$|baratos|garantizados)\b|\b(compra|comprar|vendo|vendemos|aumenta|aumentar|consigue|gana) (\d[\d.,]* )?(seguidores|followers|likes)\b/,
  ),
  p(
    'promotion',
    2,
    'ofrece marketing, SEO o páginas web',
    /\b(seo|posicionamiento (web|en google)|marketing digital|agencia (de marketing|digital|de publicidad)|diseno (web|de paginas)|pagina web profesional|tienda virtual|community manager|pauta (en|digital)|campanas publicitarias|chatbot para (tu|su))\b/,
  ),
  p(
    'promotion',
    2,
    'ofrece préstamos o créditos',
    /\b(prestamo|prestamos|credito|creditos|libranza|dinero)\b[^.?!\n]{0,40}\b(aprobad|inmediat|sin codeudor|sin fiador|reportados|facil|rapid|en \d+ (horas|minutos)|sin papeleo|desembolso)\b/,
  ),
  p(
    'promotion',
    2,
    'ofrece sus servicios',
    /\b(te|les|le) (ofrecemos|ofrezco)\b|\bofrecemos (servicios|nuestros|el mejor|planes|soluciones)\b|\bnuestros (servicios|productos|planes|paquetes)\b|\b(vendo|vendemos) (seguidores|cuentas|bases de datos|listas)\b/,
  ),
  p(
    'promotion',
    2,
    'oferta por tiempo limitado',
    /\b(descuento|promocion|oferta|precio) (exclusiv|especial|limitad|por tiempo limitado|imperdible)|\b\d{1,2} ?% (de )?(descuento|off|dcto)\b|\b(solo por hoy|ultimos cupos|cupos limitados|aprovecha (ya|ahora|hoy|esta))\b/,
  ),
  p(
    'promotion',
    2,
    'promoción en inglés',
    /\b(buy now|limited (time )?offer|free trial|click (here|the link|below)|earn (money|\$)|best price|we offer|our services|special offer|order now)\b/,
  ),
  // --- Bots y vendedores de otras empresas (propuestas B2B) ------------------------------------
  p(
    'company_bot',
    2,
    'propuesta comercial para el negocio',
    /\b(propuesta|oportunidad|alianza) (comercial|de negocio|para (tu|su) (negocio|empresa|inmobiliaria|marca))\b|\b(aumenta|aumentar|multiplica|duplica) (tus|sus) (ventas|clientes|leads)\b|\b(conseguir|captar|atraer) (mas )?(clientes|leads|compradores) para (tu|su)\b/,
  ),
  p(
    'company_bot',
    2,
    'pide agendar una demo o reunión',
    /\b(agendar|agenda|programar|coordinar) (una )?(demo|demostracion|reunion|videollamada|llamada) (para|y|de) (present|mostr|conoc|explic|contar)/,
  ),
  p(
    'company_bot',
    1,
    'se presenta en nombre de otra empresa',
    /\b(te|le|les) (escribe|saluda|contacta|habla) [a-z]+ (de|del equipo de|en representacion de)\b|\ben representacion de\b/,
  ),
  // --- Difusión masiva --------------------------------------------------------------------------
  p(
    'broadcast',
    2,
    'saludo de mensaje masivo',
    /\b(estimado|estimada|apreciado|apreciada|querido|querida) (cliente|usuario|usuaria|amigo|amiga|ciudadano|contribuyente)\b|\b(dear (customer|user|sir|madam|friend|valued)|hello dear)\b/,
  ),
  p(
    'broadcast',
    2,
    'instrucción para darse de baja',
    /\b(responde|envia|escribe|digita) (stop|baja|salir|no|cancelar)\b|\b(darte de baja|dejar de recibir|no recibir mas|unsubscribe|opt-?out|reply stop)\b/,
  ),
  p(
    'broadcast',
    2,
    'lista de difusión o plantilla sin llenar',
    /\b(lista de difusion|mensaje masivo)\b|\{\{? ?(nombre|name|first_?name|cliente) ?\}?\}|\[(nombre|name)\]/,
  ),
  // --- Encuestas automáticas -------------------------------------------------------------------
  p(
    'survey',
    2,
    'encuesta automática',
    /\b(encuesta|survey)\b|\b(califica|calificanos|evalua|puntua|valora) (nuestro|el|la|nuestra|tu|su) (servicio|atencion|experiencia)\b|\bdel (0|1) al (5|10)\b|\bque tan probable es que (nos )?recomiend|\bhow likely (are you )?to recommend\b/,
  ),
]

/** Acortadores: esconden el destino (la señal de enlace más fuerte en mensajería). */
export const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  'cutt.ly',
  't.ly',
  'rb.gy',
  'is.gd',
  'v.gd',
  'goo.gl',
  'shorturl.at',
  'ow.ly',
  'tiny.cc',
  's.id',
  't.co',
  'rebrand.ly',
  'bl.ink',
  'shor.by',
  'qrco.de',
  'u.to',
  'buff.ly',
  'short.io',
  'shorte.st',
  'adf.ly',
  'bitly.com',
  'tinyurl.is',
  'acortar.link',
  'acortaurl.com',
  'cort.as',
  'urlz.fr',
  'l.ead.me',
  'lnkd.in',
])

/** Dominios de alto riesgo (registros baratos usados en campañas de phishing). */
export const RISKY_TLDS = new Set([
  'xyz',
  'top',
  'click',
  'icu',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'ru',
  'cn',
  'vip',
  'win',
  'bid',
  'loan',
  'work',
  'rest',
  'cam',
  'sbs',
  'cfd',
  'buzz',
  'monster',
  'quest',
  'zip',
  'mov',
  'cyou',
])

/**
 * Sitios donde un CLIENTE suele compartir un inmueble (redes, mapas, portales). Un enlace a ellos
 * nunca suma como spam (el del propio portal de la inmobiliaria se agrega en cada llamada).
 */
export const TRUSTED_HOSTS = [
  'instagram.com',
  'instagr.am',
  'facebook.com',
  'fb.com',
  'fb.watch',
  'm.facebook.com',
  'wa.me',
  'whatsapp.com',
  'google.com',
  'maps.app.goo.gl',
  'goo.gl/maps',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'vm.tiktok.com',
  'fincaraiz.com.co',
  'metrocuadrado.com',
  'ciencuadras.com',
  'properati.com.co',
  'mercadolibre.com.co',
  'habi.co',
  'idealista.com',
  'airbnb.com',
  'waze.com',
  'x.com',
  'twitter.com',
  'linkedin.com',
]

/*
 * INTERÉS INMOBILIARIO (veto): lo que escribe un cliente que busca, pregunta o quiere visitar.
 * Peso 2 = claro (un 2 o más veta marcar spam, también a la IA); peso 1 = indicio.
 */
const PROPERTY =
  '(apto|aptos|apartamento|apartamentos|apartaestudio|casa|casas|inmueble|inmuebles|propiedad|propiedades|finca|lote|local|oficina|bodega|habitacion|penthouse|vivienda|duplex|proyecto|arriendo|alquiler)'

export const INTENT_PATTERNS: readonly { re: RegExp; weight: number; label: string }[] = [
  {
    weight: 2,
    label: 'busca o quiere un inmueble',
    re: new RegExp(
      `\\b(busco|buscamos|estoy buscando|necesito|quiero|queremos|quisiera|quisieramos|me gustaria|me interesa|nos interesa|estoy interesad|me intereso|deseo|pienso)\\b[^.?!\\n]{0,45}\\b(${PROPERTY.slice(1, -1)}|comprar|arrendar|alquilar|invertir en|vivir en|mudarme|mudarnos)\\b`,
    ),
  },
  {
    weight: 2,
    label: 'pregunta el precio o las condiciones',
    re: new RegExp(
      `\\b(cuanto|precio|valor|vale|cuesta|cuestan|canon|administracion)\\b[^.?!\\n]{0,40}\\b(${PROPERTY.slice(1, -1)}|el \\d{2,4}|ese|este|esa|esta)\\b`,
    ),
  },
  {
    weight: 2,
    label: 'quiere visitar',
    re: /\b(visitar(lo|la|los)?|una visita|agendar (la |una )?visita|ir a verl[oa]s?|conocer(lo|la) (en persona)?|verl[oa] (en persona|el|este|ma[nñ]ana|hoy))\b/,
  },
  {
    weight: 2,
    label: 'pregunta por un inmueble concreto',
    re: new RegExp(
      `\\b(el|la|del|de la) ${PROPERTY} (de|en|del|que)\\b[^.?!\\n]{0,40}\\?|\\b(el|la) \\d{3,4}\\b[^.?!\\n]{0,30}\\b(disponible|precio|cuanto|habitaciones|parqueadero|area)\\b`,
    ),
  },
  {
    weight: 2,
    label: 'pide información de un inmueble',
    re: new RegExp(
      `\\b(info|informacion|fotos|video|videos|ubicacion|codigo|ficha|detalles|plano|planos)\\b[^.?!\\n]{0,20}\\b(del|de la|de los|de las|de este|de esta|de ese|de esa) ${PROPERTY}`,
    ),
  },
  { weight: 2, label: 'enlace a un inmueble del portal', re: /\/propiedades\/[0-9a-f]{8}-/ },
  {
    weight: 1,
    label: 'detalle de un inmueble',
    re: /\b(habitaciones|alcobas|banos|parqueadero|parqueaderos|estrato|metros cuadrados|m2|balcon|ascensor|conjunto cerrado|cuota inicial|credito hipotecario|leasing|subsidio de vivienda)\b/,
  },
  {
    weight: 1,
    label: 'pregunta disponibilidad',
    re: /\b(sigue disponible|esta disponible|aun disponible|todavia disponible|lo tienen|la tienen)\b/,
  },
  { weight: 1, label: 'menciona un inmueble', re: new RegExp(`\\b${PROPERTY}\\b`) },
  {
    weight: 2,
    label: 'interés inmobiliario en inglés',
    re: /\b(looking (for|to (buy|rent))|interested in (the|your|this|an?) (apartment|house|property|condo)|(buy|rent) (an?|the) (apartment|house|property)|schedule a (visit|viewing))\b/,
  },
]

/** Palabras muy comunes del inglés (detectar un mensaje masivo en inglés). */
export const ENGLISH_WORDS = new Set([
  'the',
  'you',
  'your',
  'our',
  'we',
  'to',
  'and',
  'for',
  'with',
  'this',
  'is',
  'are',
  'now',
  'free',
  'click',
  'get',
  'of',
  'in',
  'on',
  'have',
  'has',
  'will',
  'can',
  'my',
  'it',
  'be',
  'hello',
  'hi',
  'dear',
  'please',
  'today',
  'offer',
  'link',
  'here',
  'only',
  'from',
])
