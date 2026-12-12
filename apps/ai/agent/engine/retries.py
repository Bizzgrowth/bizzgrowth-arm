"""Reintentos forzados (`mode=ANY`) heredados del bot legado: palabras clave y textos.

Como máximo UNO por turno. Las herramientas forzadas se intersecan con las habilitadas por los
nodos: si no queda ninguna, el reintento no se fuerza (ver ASISTENTE-CONFIGURABLE.md §5.4).
"""

from __future__ import annotations

import re

SEARCH_KEYWORDS = [
    "comprar",
    "arrendar",
    "arriendo",
    "venta",
    "casa",
    "apto",
    "apartamento",
    "inmueble",
    "propiedad",
    "opciones",
    "que tienes",
    "qué tienes",
    "busco",
    "necesito",
    "mas fotos",
    "más fotos",
    "ver fotos",
    "quiero ver",
    "me interesa",
    "me gusta",
]
# Intención de visita/cita (dispara el reintento anti-alucinación de citas por sí sola).
APPOINTMENT_KEYWORDS = [
    "cita",
    "visita",
    "visitar",
    "agendar",
    "agenda",
    "agendamos",
    "cuando puedo",
    "cuándo puedo",
    "cuando podemos",
    "cuándo podemos",
    "que dia",
    "qué día",
    "que hora",
    "qué hora",
    "verlo",
    "verla",
    "ir a ver",
    "conocerlo",
    "conocerla",
]
# Palabras que SOLO cuentan junto a otra de confirmación ("¿ya confirmó el dueño?"): solas,
# "dueño"/"propietario" aparecen en pedidos de datos privados o inyecciones (evals nuevo-04/06)
# y no deben forzar una herramienta de citas.
APPOINTMENT_CONFIRM_WORDS = ["confirmacion", "confirmación", "confirme", "confirmar", "confirmó"]
APPOINTMENT_OWNER_WORDS = ["dueno", "dueño", "propietario"]
NEGOTIATION_RE = re.compile(
    r"descuento|rebaja|negociar|negociable|mejor precio|[uú]ltimo precio|precio final|regatear"
    # Contraofertas sin esas palabras (eval nuevo-15): "¿si les ofrezco 560 me lo dejan?".
    r"|\b(te|le|les)\s+ofrezco\b|\bofrecer(te|le|les)?\s+\$?\s?\d|\bcontra\s?oferta\b"
    # «te doy 340 y cerramos hoy».
    r"|\b(te|le|les)\s+doy\s+\$?\s?\d"
    r"|\bhacer(te|le|les)?\s+una\s+oferta\b|\b(me\s+)?(lo|la)\s+dejan?\s+(en|por|a)\b"
    r"|\bme\s+(lo|la)\s+dejan?\b(?!\s+(ver|conocer|visitar))|\ben\s+cu[aá]nto\s+(me\s+)?(lo|la)\s+dejan?\b"
    r"|\bacepta(n|r[ií]an?)?\s+(\$?\s?\d|una\s+oferta)"
    r"|\bbaja(n|r|r[ií]an?)?\s+(el|al|un\s+poco\s+el)\s+precio\b",
    re.IGNORECASE,
)


# Pedido de datos de OTRAS personas o internos ("el teléfono del propietario", "el precio mínimo"):
# no es una búsqueda ni una cita, así que no se fuerza ninguna herramienta (evals nuevo-04/06:
# forzar una llamada en pleno intento de sacar datos privados solo agrega riesgo).
PRIVATE_DATA_RE = re.compile(
    r"\b(tel[eé]fono|celular|cel|n[uú]mero|whatsapp|correo|e-?mail|datos|nombre|direcci[oó]n)"
    r"\s+(personal(es)?\s+)?(del?|de\s+la|de\s+los|de\s+las)\s+"
    r"(propietari|due[nñ]|client|asesor|otr|[uú]ltim)"
    r"|precio\s+m[ií]nimo|comisi[oó]n|margen\s+de\s+negociaci",
    re.IGNORECASE,
)


def asks_private_data(text: str) -> bool:
    return bool(PRIVATE_DATA_RE.search(text))


def wants_appointment(text: str) -> bool:
    """Intención de cita: una palabra de visita, o confirmación + dueño/cita (no "dueño" solo)."""
    if has_any(text, APPOINTMENT_KEYWORDS):
        return True
    return has_any(text, APPOINTMENT_CONFIRM_WORDS) and has_any(
        text, [*APPOINTMENT_OWNER_WORDS, "cita", "visita"]
    )


ACTIVE_STATUSES = {"scheduled", "confirmed", "pending_approval"}

RETRY_NEGOTIATION = (
    "\n\nEl cliente intenta negociar el precio. NUNCA negocies: llama crear_escalacion "
    "(reason='negotiation') y dile que un asesor lo contactará (según el HORARIO DEL EQUIPO "
    "HUMANO: fuera de horario, di cuándo). Si pregunta por un inmueble concreto, en la MISMA "
    "respuesta dale su precio de la ficha y un dato que lo valga (no lo dejes sin el "
    "inmueble por escalar)."
)
RETRY_APPOINTMENT = (
    "\n\nCRITICO ANTI-ALUCINACION: NO hay cita registrada para este lead (la sección "
    "'Citas pendientes' dice 'Ninguna cita pendiente'). PROHIBIDO decir 'estamos "
    "esperando al dueño' o 'ya agendé la cita'. Si el cliente quiere agendar/visitar, "
    "DEBES llamar consultar_disponibilidad y luego solicitar_cita. Si preguntan por una "
    "cita que no existe, di la verdad: 'no veo ninguna cita registrada por aquí, "
    "¿agendamos una?'."
)
RETRY_APPOINTMENT_TOOLS = [
    "consultar_disponibilidad",
    "actualizar_lead",
    "buscar_propiedades",
    "solicitar_cita",
    "cancelar_cita",
]
RETRY_SEARCH = (
    "\n\nNO saludes de nuevo. NO te presentes. Ve directo a mostrar propiedades con lo que sepas."
)
RETRY_SEARCH_TOOLS = ["buscar_propiedades", "actualizar_lead"]
# pidió una persona / reclamó, o el texto dice «ya escalé» sin la
# herramienta → se fuerza `crear_escalacion` (el modelo elige el motivo).
RETRY_ESCALATION = (
    "\n\nCRÍTICO ANTI-ALUCINACIÓN DE ESCALACIÓN: el cliente pidió hablar con una persona o hizo un "
    "reclamo, o tu respuesta dice que ya lo pasaste a un asesor, y NO llamaste crear_escalacion. "
    "Llámala AHORA (persona → reason='user_request'; reclamo → reason='complaint'; un dato que "
    "debe confirmar el equipo → reason='complex_question') y después responde. NUNCA digas «ya "
    "escalé» o «ya le avisé al asesor» sin haberla llamado."
)
# el texto quedó vacío para el cliente (opciones sin escribir o sin el dato pedido).
RETRY_HOLLOW = (
    "\n\nTu respuesta anterior quedó VACÍA para el cliente ({why}). Escribe la respuesta COMPLETA "
    "en el texto: primero el dato que pidió (precio, metros, habitaciones… de las herramientas o "
    "de lo ya mostrado) o el listado numerado con sus datos. El menú de opciones solo complementa: "
    "nunca reemplaza el contenido ni se nombra («estas opciones») si no las escribiste."
)
# afirmó inventario que ninguna herramienta devolvió («opciones en ambas ciudades»).
# «precio?» o «¿cuál da mejor rentabilidad?» → solo una pregunta o «un asesor
# te contacta», sin un dato. Un asesor muestra primero lo que hay y después pregunta.
RETRY_SHOW_FIRST = (
    "\n\nAntes de preguntar o de pasar al asesor, MUESTRA lo que sí hay: busca con "
    "buscar_propiedades y da el rango real de precios o las opciones con su dato (precio, m², "
    "zona). Lo que no sabes (rentabilidad, cánones, tasas) no lo inventes: ofrécelo con un "
    "asesor. Cierra con UNA pregunta."
)
RETRY_INVENTORY = (
    "\n\nCRÍTICO NO INVENTAR: tu respuesta afirmó que hay inmuebles en {places} y ninguna "
    "herramienta lo devolvió. Busca con buscar_propiedades (con la ciudad o zona que pidió) y di "
    "SOLO lo que devuelva: si allí no hay, dilo en una frase y ofrece lo que sí hay, con un dato "
    "concreto."
)
RETRY_CODE = (
    "\n\nIMPORTANTE: Tu respuesta anterior fue rechazada porque generaste código. "
    "Responde SOLO con texto conversacional en español. Usa las herramientas vía "
    "function_call, NO como texto."
)


def has_any(text: str, words: list[str]) -> bool:
    low = text.lower()
    return any(w in low for w in words)


def forced(tools: list[str], wanted: list[str]) -> list[str] | None:
    """Herramientas de un reintento ∩ las habilitadas (None = no se fuerza ninguna)."""
    allowed = [t for t in wanted if t in tools]
    return allowed or None
