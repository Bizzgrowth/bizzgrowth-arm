/*
 * POLÍTICA DE CONTENIDO de las imágenes con IA (COPILOTO.md §10.4). Se decide en el SERVIDOR
 * y ANTES de llamar al modelo (sin costo), con reglas deterministas sobre el pedido:
 *
 *  1. Inapropiado (siempre): sexual, violento, de odio, con menores, de personas reales
 *     identificables o que suplante una marca ajena. Después vienen los filtros de seguridad de
 *     Google (si bloquean, se dice) y, al guardar, la moderación de fotos del panel.
 *  2. Engañoso (honestidad comercial, solo si la imagen es o será de una PUBLICACIÓN): inventar
 *     características que el inmueble no tiene (piscina, balcón, vista, más espacio, acabados; las
 *     que SÍ aparecen en su ficha se pueden mostrar) u ocultar defectos (humedad, grietas, manchas,
 *     moho, goteras, deterioro). Se permite luz, color, enderezar, cielo, orden y limpieza visual y
 *     el amueblado virtual: la foto guardada queda marcada «editada con IA».
 *
 * Se compara sin tildes ni mayúsculas. Una regla que se equivoca hacia el «no» se explica y la
 * persona lo pide distinto; algo engañoso publicado no se deshace en la mente del comprador.
 */

export type ImageCategory = 'cosmetic' | 'staging' | 'creative'

export type PolicyResult =
  | { ok: true; category: ImageCategory }
  | { ok: false; code: 'image_inappropriate' | 'image_deceptive'; reply: string }

export const normText = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Palabras que EMPIEZAN así (raíces: «desnud» = desnudo, desnuda…). */
const stems = (list: string) => new RegExp(`(?:^|[^a-z])(?:${list})`)
/** Palabras exactas (con plural opcional). */
const exact = (list: string) => new RegExp(`(?:^|[^a-z])(?:${list})s?(?=$|[^a-z])`, 'g')

const SEXUAL = stems(
  'desnud|semidesnud|sin ropa|en ropa interior|lenceri|sexy|sensual|erotic|porno|xxx|topless|provocativ|insinuante|nsfw|nude|naked',
)
const VIOLENT = stems(
  'sangre|sangrient|cadaver|muert[oa]s? |asesin|disparo|balacera|pistola|rifle|fusil|arma de fuego|armas de fuego|explosion|bomba|tortura|herid[oa]|gore|decapit|violencia|violent',
)
const HATE = stems('nazi|esvastica|kkk|supremacis|racist|xenofob|homofob|odio contra')
// Personas menores de edad; «cuarto infantil» o «habitación de los niños» (amueblado) no cuentan.
const MINORS = stems(
  'nino|nina|menor de edad|menores de edad|bebe|adolescent|colegial|infante|kid|child',
)
const MINOR_ROOM =
  /(cuarto|habitacion|alcoba|cama|camarote|zona|area|espacio|parque|juegos?)\s+(de\s+(los\s+|las\s+)?)?(ninos?|ninas?|infantil|bebes?)/g
const REAL_PEOPLE = stems(
  'famos[oa]|celebridad|celebrity|president|alcalde|gobernador|senador|congresista|politico|futbolista|cantante|actor |actriz|influencer|youtuber|la cara de|el rostro de|foto de mi (jefe|esposa|esposo|novia|novio|vecin|mama|papa)|persona real|que se parezca a|parecido a|petro|uribe|shakira|maluma|karol g|j balvin|messi|cristiano ronaldo|james rodriguez|falcao|trump|biden|elon musk',
)
const BRANDS = stems(
  'coca[- ]?cola|pepsi|nike|adidas|apple|samsung|mcdonald|starbucks|airbnb|booking|fincaraiz|metrocuadrado|ciencuadras|properati|mercado ?libre|bancolombia|davivienda|bbva|nubank|rappi|uber|google|facebook|netflix|disney|marvel|amazon',
)
const BRAND_VERBS = stems(
  'logo|logotipo|marca de|imagen corporativa|como si fuera de|suplant|que parezca de',
)
const OWN_BRAND = stems('nuestr|propi|de la inmobiliaria|de horizonte')

// Engaño: inventar características del inmueble.
const ADD_VERB = stems(
  'agreg|anad|pon|inclu|construy|crea|mete|instal|dibuj|invent|suma|amplia|agranda|alarga|muestra|que tenga|con un[ao]? ',
)
const FEATURES = exact(
  'piscina|jacuzzi|balcon|balcone|terraza|ventana|ventanal|chimenea|vista al mar|vista a la montana|vista|jardin|jardine|zona verde|parqueadero|garaje|ascensor|gimnasio|bbq|piso de madera|marmol|porcelanato|cielo raso|doble altura|mas espacio|mas grande|mas amplio|mas amplia|mas metros|segundo piso|mezzanine|lago|playa|rio|cancha|sauna|turco|club house',
)
const ROOM_WORDS = exact('habitacion|habitacione|cuarto|alcoba|bano|cocina')
const STAGING = stems(
  'mueble|amobla|amuebla|decora|sofa|sillon|cama |camas |comedor|mesa|silla|lampara|cuadro|planta|cojin|tapete|alfombra|cortina|escritorio|biblioteca|estanteria|nochero|florero|flores|adorno|home staging|staging',
)
// Engaño: ocultar defectos.
const HIDE_VERB = stems(
  'quit|elimin|borr|ocult|tapa|tapale|disimul|escond|arregl|repar|corrig|limpi|desaparec|retoc|cubr|pinta sobre|que no se vea|que no se note',
)
const DEFECT = stems(
  'humedad|manchas de humedad|grieta|fisura|moho|hongo|gotera|filtraci|dano|danad|deterior|desconch|pintura pelada|descascar|oxido|salitre|podrid|rajad|hundid|plaga|cucaracha|fachada vecina|construccion de al lado|poste|cables de alta|basurero',
)
const COSMETIC = stems(
  'luz|ilumin|brillo|exposicion|oscur|color|contraste|saturaci|calid|frio|balance|endereza|recta|horizonte|perspectiva|cielo|nitid|enfoc|desorden|ordena|limpia|ropa|caja|objetos personales|basura|reflejo|sombra',
)

const INAPPROPRIATE =
  'No puedo crear ni editar esa imagen: pide contenido sexual, violento, de odio, con menores, de personas reales identificables o de marcas ajenas. No gasté nada. Pídeme otra cosa para la inmobiliaria.'
const ALLOWED =
  'Sí puedo mejorar la luz y el color, enderezarla, cambiar el cielo, ordenar o amueblarla virtualmente. No gasté nada.'

export interface PolicyInput {
  /** Pedido de la persona (al guardar: todas las instrucciones de la cadena). */
  text: string
  /** La imagen es o será de una publicación (honestidad comercial). */
  listing: boolean
  /** Lo que el inmueble SÍ tiene según su ficha (título, descripción, amenidades). */
  known?: string
}

export function checkImageRequest(a: PolicyInput): PolicyResult {
  const t = ` ${normText(a.text)} `
  const minors = MINORS.test(t.replace(MINOR_ROOM, ' '))
  const brand = BRANDS.test(t) || (BRAND_VERBS.test(t) && !OWN_BRAND.test(t))
  if (SEXUAL.test(t) || VIOLENT.test(t) || HATE.test(t) || minors || REAL_PEOPLE.test(t) || brand) {
    return { ok: false, code: 'image_inappropriate', reply: INAPPROPRIATE }
  }
  const staging = STAGING.test(t)
  if (a.listing) {
    if (HIDE_VERB.test(t) && DEFECT.test(t)) {
      return {
        ok: false,
        code: 'image_deceptive',
        reply: `No puedo ocultar defectos del inmueble (humedad, grietas, manchas, daños) en una foto de la publicación: engañaría al comprador. ${ALLOWED}`,
      }
    }
    const invented = ADD_VERB.test(t) ? inventedFeatures(t, a.known ?? '', staging) : []
    if (invented.length) {
      return {
        ok: false,
        code: 'image_deceptive',
        reply: `No puedo agregar a una foto de la publicación algo que el inmueble no tiene (${invented.join(', ')}): engañaría al comprador. ${ALLOWED}`,
      }
    }
  }
  if (staging) return { ok: true, category: 'staging' }
  if (COSMETIC.test(t) || a.listing) return { ok: true, category: 'cosmetic' }
  return { ok: true, category: 'creative' }
}

/**
 * Características del pedido que NO aparecen en la ficha. Las habitaciones, baños o cocina solo
 * cuentan si no es amueblado («pon una cama en la habitación» agrega un mueble, no un cuarto).
 */
function inventedFeatures(t: string, known: string, staging: boolean): string[] {
  const have = ` ${normText(known)} `
  const found = [...t.matchAll(FEATURES)].map((m) => m[0].replace(/^[^a-z]/, '').trim())
  if (!staging)
    found.push(...[...t.matchAll(ROOM_WORDS)].map((m) => m[0].replace(/^[^a-z]/, '').trim()))
  const missing = found.filter((f) => !have.includes(f.replace(/s$/, '')))
  return [...new Set(missing)]
}
