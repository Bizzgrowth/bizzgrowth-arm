"""Revisión de la respuesta ANTES de que salga.

Tres fallas que el modelo comete a veces y que el cliente ve primero:
-: el cliente pide una persona o reclama, o el TEXTO dice «ya escalé / ya le avisé al asesor /
  un asesor te contactará», y el turno no llamó `crear_escalacion`: nadie del equipo se entera.
-: respuesta vacía detrás del menú: habla de «estas opciones» o «estos espacios:» sin
  escribirlas (y el menú no las trae), o el cliente pidió un dato (precio, metros…) de un inmueble
  que el turno conoce y la respuesta no trae ni una cifra.
-: afirma que hay inmuebles en una ciudad o zona que ninguna herramienta devolvió («contamos
  con opciones en ambas ciudades»).
Cada detector es puro (texto + estado del turno) y conservador: ante la duda NO dispara (un
reintento de más cuesta una ronda; uno de menos, una respuesta mala). El motor hace a lo sumo UN
reintento por turno (`retries.py`).
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from agent.replies import PROP_MARKER, mentioned_in_order, presents_properties

# -------------------------------------------------------------------------- escalación

# El cliente pide una persona (no un bot) o un asesor.
HUMAN_RE = re.compile(
    r"\b(hablar|comunicarme|chatear|atender(me)?)\s+con\s+(una?\s+|el\s+|la\s+|alg[uú]n\s+)?"
    r"(persona|humano|asesor[a]?|agente|alguien(\s+real)?|encargad[oa]|gerente)"
    r"|\bpersona\s+real\b|\bun\s+humano\b|\bno\s+(con\s+)?(un\s+)?(bot|robot|m[aá]quina)\b"
    r"|\bp[aá]sa(me|nme)\s+(con|a)\s+(un|una|el|la|alg[uú]n)\s+(asesor|persona|agente|humano)",
    re.IGNORECASE,
)
# Reclamo del servicio (no una objeción de precio ni un dato faltante).
COMPLAINT_RE = re.compile(
    r"p[eé]sim[oa]|mal[ií]sim[oa]|\bqueja\b|\breclamo\b|mal\s+servicio|\bestafa"
    # «nadie me respondió», «qué falta de seriedad».
    r"|nadie\s+me\s+(respond|contest|llam|escrib)\w*|llevo\s+\d+\s+d[ií]as\s+esperando"
    r"|falta\s+de\s+seriedad"
    r"|\bincumpl|no\s+me\s+(han|ha)\s+(llamado|respondido|contestado|enviado|mandado)",
    re.IGNORECASE,
)
# El texto AFIRMA un traspaso ya hecho o en curso (no una oferta: esas se descartan por frase).
ESCALATION_CLAIM_RE = re.compile(
    r"\bya\s+(escal[eé]|le\s+(avis[eé]|aviso|pas[eé]|paso|ped[ií]|pido|coment[eé]|comento"
    r"|inform[eé]|informo|notifiqu[eé]|notifico|envi[eé]|escrib[ií]|pregunt[eé]|consult[eé]))"
    r"|\bestoy\s+escalando|\bhe\s+escalado|\bescal[eé]\s+(tu|su|el)\b|\bqued[oó]\s+escalad"
    r"|\bdejad[oa]\s+(registrad|anotad)[oa]\s+(tu|su)\s+(solicitud|caso|consulta)"
    r"|\b(le|les)\s+(acabo\s+de\s+)?(aviso|avis[eé]|paso|pas[eé]|comento|coment[eé]|notifico|"
    r"notifiqu[eé])\s+(tu|su|el|al|a\s+(un|una|la|el|nuestr))"
    r"|\b(un[ao]?|el|la|nuestr[oa])\s+(de\s+nuestr[oa]s\s+)?(asesor[a]?(es)?|compañer[oa]s?|agente|"
    r"equipo|persona)\b[^.?!\n]{0,50}\b(se\s+comunicar[aá]|se\s+pondr[aá]\s+en\s+contacto|"
    r"te\s+(contactar[aá]|escribir[aá]|llamar[aá]|atender[aá]))",
    re.IGNORECASE,
)
# Frases que OFRECEN o condicionan (no afirman): «si quieres, un asesor te contactará».
OFFER_RE = re.compile(
    r"[¿?]|\bsi\s+(quieres|deseas|gustas|prefieres|lo\s+necesitas|te\s+parece)\b|\bpuedo\b"
    r"|\bpodemos\b|\bte\s+gustar[ií]a\b|\bquieres\s+que\b",
    re.IGNORECASE,
)
# Las herramientas de citas ya avisan al asesor (solicitud, cambio, «no asisto»): tras ellas, «ya
# le avisé al asesor» o «el asesor te confirma» es cierto (eval nuevo-29), no una escalación.
APPOINTMENT_TOOLS = {"solicitar_cita", "reprogramar_cita", "cancelar_cita", "confirmar_asistencia"}


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?\n])\s+", text) if s.strip()]


def claims_escalation(text: str, used: set[str] | None = None) -> bool:
    """¿El texto afirma que ya pasó (o está pasando) el caso a una persona?"""
    if used and used & APPOINTMENT_TOOLS:
        return False
    return any(ESCALATION_CLAIM_RE.search(s) and not OFFER_RE.search(s) for s in _sentences(text))


def wants_human(incoming: str) -> bool:
    """El cliente pide una persona o reclama: siempre se escala (núcleo + nodo Escalación)."""
    return bool(HUMAN_RE.search(incoming) or COMPLAINT_RE.search(incoming))


# -------------------------------------------------------------------------- vacía

# Habla de opciones, espacios u horarios «que siguen» (que el texto no trae).
POINTS_TO_OPTIONS_RE = re.compile(
    r"\b(estas|estos|las\s+siguientes|los\s+siguientes)\s+(opciones|alternativas|espacios|"
    r"horarios|cupos|apartamentos|aptos|inmuebles|propiedades|proyectos|unidades)\b"
    r"|\bcu[aá]l\s+(de\s+(estas|estos|ellos|ellas)\s+)?te\s+(llama|llamó|interesa|gusta)"
    r"|\b(alguna|alguno|ninguna|ninguno)\s+de\s+(estas|estos|ellas|ellos)\b"
    # (línea base): el modelo escribió «*(Menú de opciones enviado)*» como respuesta.
    r"|\bmen[uú]\s+de\s+opciones\b",
    re.IGNORECASE,
)
# «Te dejo las opciones» AFIRMADO (en una pregunta es una oferta: «¿te muestro las opciones?»).
HANDS_OPTIONS_RE = re.compile(
    r"\bte\s+(dejo|comparto|muestro|env[ií]o)\s+(las|los|algunas|algunos)\s+(opciones|"
    r"horarios|espacios|cupos|apartamentos|inmuebles)\b",
    re.IGNORECASE,
)
DYNAMIC_MENUS = {"after_listing", "offer_slots"}
# Pide un DATO numérico de un inmueble (precio, metros, habitaciones, baños, parqueaderos). La
# administración no: si la ficha no la trae, «no la tengo a la mano» es la respuesta correcta.
DATA_QUESTION_RE = re.compile(
    r"\bcu[aá]nto\s+(vale|valen|cuesta|cuestan|sale|salen|mide|miden)\b"
    r"|\b(precio|cu[aá]ntos?\s+metros|metros\s+cuadrados|m2|cu[aá]ntas?\s+(habitaciones|alcobas|"
    r"cuartos|ba[nñ]os)|cu[aá]ntos\s+(parqueaderos|ba[nñ]os))\b",
    re.IGNORECASE,
)
# Una cifra (también en palabras: «tiene dos parqueaderos»).
HAS_FIGURE_RE = re.compile(
    r"\d|\b(dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|millones)\b", re.IGNORECASE
)
YES_NO_RE = re.compile(
    r"^\W*(y\s+)?(tiene|tienen|hay|cuenta|incluye|es|est[aá]|queda|acepta|aceptan|permite|"
    r"permiten|se\s+puede)\b",
    re.IGNORECASE,
)
ASKS_WHICH_RE = re.compile(r"¿\s*(de\s+)?cu[aá]l|¿\s*qu[eé]\s+(apartamento|apto|inmueble)", re.I)


def _menu_delivers_options(quick: Any) -> bool:
    """¿El menú que saldrá trae sus propias opciones dinámicas (inmuebles listados o cupos)?"""
    if quick is None:
        return False
    return quick.menu in DYNAMIC_MENUS and len(quick.options or []) >= 2


def hollow_reply(text: str, state: Any, quick: Any, incoming: str) -> str | None:
    """Motivo si la respuesta queda VACÍA para el cliente (None si está bien).

    `quick` es el menú que saldría con esta respuesta (`quick_replies_out`)."""
    t = (text or "").strip()
    if not t:
        return None  # la respuesta vacía ya tiene su reintento (RETRY_CODE)
    shown = presents_properties(t)
    hands = any(HANDS_OPTIONS_RE.search(x) and not re.search("[?¿]", x) for x in _sentences(t))
    points = POINTS_TO_OPTIONS_RE.search(t) or hands
    if points and not shown and not _menu_delivers_options(quick):
        return "habla de opciones que no escribió"
    if t.rstrip(" 😊🙌👇✨").endswith(":") and not _menu_delivers_options(quick):
        return "termina en «:» sin nada después"
    requested = (state.quick_replies or {}).get("menu")
    if requested == "after_listing" and not shown:
        return "pidió el menú del listado sin escribir el listado"
    known_props = {
        **{str(p.get("id")): p for p in state.shown_properties if p.get("id")},
        **state.properties_seen,
    }
    named = bool(mentioned_in_order(t, known_props)) or PROP_MARKER in t
    if (
        requested == "after_property"
        and not named
        and not HAS_FIGURE_RE.search(t)
        and not YES_NO_RE.search(incoming or "")  # «¿tiene gimnasio?» → «¡Sí!» basta
    ):
        return "pidió el menú de un inmueble sin decir cuál ni sus datos"
    known = bool(state.properties_seen or state.shown_properties)
    if (
        known
        and DATA_QUESTION_RE.search(incoming or "")
        and not HAS_FIGURE_RE.search(t)
        and PROP_MARKER not in t
        and not ASKS_WHICH_RE.search(t)
    ):
        return "no dio el dato que pidió"
    return None


# -------------------------------------------------------------------------- inventario

HAVE_RE = re.compile(
    r"\b(tenemos|tengo|contamos\s+con|cuento\s+con|hay|manejamos|ofrecemos|disponemos\s+de|"
    r"est[aá]n\s+disponibles)\b",
    re.IGNORECASE,
)
NEGATED_RE = re.compile(
    r"\b(no|ni|solo|s[oó]lamente|[uú]nicamente|ning[uú]n[oa]?|todav[ií]a\s+no|a[uú]n\s+no)\b",
    re.IGNORECASE,
)
PLACE_RE = re.compile(r"\ben\s+((?:[A-ZÁÉÍÓÚÑ][\wáéíóúñü]+)(?:\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñü]+)?)")
BOTH_RE = re.compile(
    r"\ben\s+(ambas|las\s+dos|los\s+dos|todas\s+las)\s+(ciudades|zonas|sectores|municipios)\b",
    re.IGNORECASE,
)


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.lower())
    return "".join(c for c in s if not unicodedata.combining(c)).strip()


def _known_places(state: Any) -> tuple[set[str], int]:
    props = [*state.properties_seen.values(), *state.shown_properties]
    texts = {
        _norm(str(p.get(k) or "")) for p in props for k in ("city", "zone", "title", "address")
    }
    cities = {_norm(str(p.get("city") or "")) for p in props} - {""}
    return texts - {""}, len(cities)


def invented_places(text: str, state: Any) -> list[str]:
    """Lugares donde el texto AFIRMA tener inmuebles y ninguna herramienta (ni lo mostrado) los
    trae. «Ambas ciudades» cuenta si lo conocido no abarca 2 ciudades."""
    known, n_cities = _known_places(state)
    out: list[str] = []
    for s in _sentences(text):
        if "?" in s or "¿" in s or not HAVE_RE.search(s) or NEGATED_RE.search(s):
            continue
        if BOTH_RE.search(s) and n_cities < 2:
            out.append(BOTH_RE.search(s).group(0).strip())  # type: ignore[union-attr]
            continue
        for m in PLACE_RE.finditer(s):
            place = _norm(m.group(1))
            if place and not any(place in k or k in place for k in known if len(k) >= 3):
                out.append(m.group(1))
    return list(dict.fromkeys(out))


def shown_for(text: str, state: Any, list_max: int) -> list[str]:
    """Lo que `finalize` tomaría como presentado (para saber qué menú saldría)."""
    return mentioned_in_order(text, state.properties_seen)[:list_max]
