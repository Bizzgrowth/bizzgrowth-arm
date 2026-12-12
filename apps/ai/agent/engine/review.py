"""«Pensar antes de hablar»: la revisión del borrador como la haría el mejor asesor.

El plan va ANTES (`plan.py`, en el contexto del turno, sin llamadas extra). Aquí, DESPUÉS de
redactar, se revisa el borrador con preguntas de asesor, no con prohibiciones sueltas:
- ¿Respondí TODO lo que preguntó, en todos sus mensajes? («y que tengan balcón» sin respuesta)
- ¿Un cliente molesto oyó primero una disculpa? («Entendido. Ya he notificado…»)
- ¿A un «ok» le contesté corto, avanzando un paso? (615 caracteres tras «ok»)
- ¿Al que pide descuento le di el precio y el valor antes de pasarlo al asesor?
- ¿Cierro con UNA sola pregunta, al final? (: dos preguntas de cierre en un mensaje)

Lo de forma (la pregunta de cierre) se arregla sin llamar al modelo (`tidy_closing`). Lo de fondo
pide UNA revisión: el borrador y las notas vuelven al modelo SIN herramientas (nada se ejecuta dos
veces) sobre la misma conversación del turno; el prefijo cacheado se reutiliza. Solo hay llamada
extra cuando la revisión falla, y a lo sumo una por turno.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from agent.engine.answer_checks import COMPLAINT_RE, DATA_QUESTION_RE
from agent.engine.retries import NEGOTIATION_RE
from agent.replies import presents_properties


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", (s or "").lower())
    return "".join(c for c in s if not unicodedata.combining(c))


# Lo que un cliente pregunta de un inmueble (sin tildes). Clave → cómo puede aparecer en la
# respuesta. Lista cerrada a propósito: ante la duda no se revisa (conservador).
FEATURES: dict[str, str] = {
    "balcon": r"balcon",
    "parqueadero": r"parqueader|garaje|estacionamiento",
    "gimnasio": r"gimnasio|\bgym\b",
    "piscina": r"piscina",
    "terraza": r"terraza",
    "patio": r"patio",
    "ascensor": r"ascensor",
    "mascota": r"mascota|perr|gat[oa]s?\b",
    "administracion": r"administracion|admon",
    "estrato": r"estrato",
    "subsidio": r"subsidio",
}
FEATURE_ASK = {k: re.compile(rf"\b{k}", re.I) for k in FEATURES} | {
    "parqueadero": re.compile(r"\bparqueader|\bgaraje", re.I),
    "mascota": re.compile(r"\bmascota|\bperr[oa]|\bgat[oa]", re.I),
    "administracion": re.compile(r"\badministracion|\badmon\b", re.I),
}

ACK_RE = re.compile(
    r"^\W*(ok(ay|i)?|dale|listo|perfecto|bueno|vale|va|de acuerdo|entendido|claro|s[ií]|"
    r"genial|super|okis|👍|👌)\W*$",
    re.IGNORECASE,
)
ACK_MAX_CHARS = 220
APOLOGY_RE = re.compile(
    r"lament|disculp|perd[oó]n|\bsiento\b|qu[eé] pena|entiendo (tu|su) (molestia|frustraci)",
    re.IGNORECASE,
)
UPSET_RE = re.compile(
    r"molest[oa]|cansad[oa] de esperar|demora|nadie me|no me (han|ha) |p[eé]sim|mal servicio",
    re.IGNORECASE,
)
PRICE_RE = re.compile(r"\$\s?\d|\d{1,3}(\.\d{3}){2}|\d+\s*(millones|mill\b|M\b)", re.I)
# Lo que no sabemos (no se inventa: va con el asesor), pero que pide mostrar lo que sí hay.
UNKNOWN_FIGURES_RE = re.compile(
    r"rentabilidad|rentable|invertir|inversi[oó]n|valorizaci|para\s+arrendar|retorno", re.I
)


def vague_question(incoming: str, state: Any) -> bool:
    """«precio?» sin decir de cuál y sin ningún inmueble en la conversación."""
    short = len((incoming or "").split()) <= 3 and DATA_QUESTION_RE.search(incoming or "")
    # «¿cuánto vale este?» señala algo concreto (una foto, un anuncio): ahí se pregunta cuál.
    pointed = re.search(r"\b(este|esta|ese|esa|eso|esto|aquel|aquella)\b", incoming or "", re.I)
    known = state.properties_seen or state.shown_properties or state.shown_list
    return bool(short) and not pointed and not known


COMPETITION_RE = re.compile(
    r"otra\s+(constructora|inmobiliaria)|la\s+competencia|en\s+otro\s+(lado|proyecto|conjunto)"
    r"|me\s+(ofrecen|est[aá]n\s+ofreciendo)",
    re.I,
)
# compara entre opciones propias (no con la competencia: eso es COMPETITION_RE).
COMPARE_RE = re.compile(
    r"diferencias?\b|me\s+recomiendas|recomendar[ií]as|estoy\s+entre|cu[aá]l\s+es\s+mejor"
    r"|cu[aá]l\s+(me\s+)?conviene|comparar|comparaci[oó]n",
    re.I,
)
# Una propuesta de VISITA (verlo, conocerlo, agendar, recorrerlo), no «¿cuál te llama la atención?».
VISIT_RE = re.compile(
    r"visit|conoc|agend|\bcita\b|recorr|\bver(lo|la|los|las)\b|(lo|la|los|las)\s+vemos|te\s+muestro",
    re.I,
)
BOLD_MD_RE = re.compile(r"\*\*(.+?)\*\*")
BACKREF_RE = re.compile(
    # Solo «el que TE pregunté / el de antes»: «el que vi publicado» (eval legado-01) habla de un
    # anuncio, no de algo ya conversado.
    r"el\s+que\s+te\s+(pregunt|dije|coment)|el\s+de\s+(antes|ayer|la\s+otra\s+vez)",
    re.I,
)


def _names_any(text: str, titles: list[str]) -> bool:
    """¿El texto nombra alguno de esos inmuebles (su título o su número: «el 406»)?"""
    low = text.lower()
    for t in titles:
        if t.lower() in low or any(re.search(rf"\b{n}\b", text) for n in re.findall(r"\d{3}", t)):
            return True
    return False


def whatsapp_bold(text: str) -> str:
    """«**dato**» (Markdown) → «*dato*» (negrita de WhatsApp):."""
    return BOLD_MD_RE.sub(r"*\1*", text or "")


def shows_nothing(incoming: str, text: str, state: Any) -> bool:
    """Pidió algo que se responde mostrando lo que hay (pregunta vaga, inversión) y el borrador no
    trae ni una cifra ni un inmueble, sin haber buscado: un asesor muestra primero."""
    if state.search_calls or PRICE_RE.search(text or "") or presents_properties(text or ""):
        return False
    return vague_question(incoming, state) or bool(UNKNOWN_FIGURES_RE.search(incoming or ""))


FEATURE_LABELS = {"balcon": "balcón", "administracion": "administración"}


def asked_features(incoming: str) -> list[str]:
    """Características de la lista cerrada que el cliente nombró (para el plan del turno)."""
    asked = _norm(incoming)
    return [FEATURE_LABELS.get(k, k) for k, ask in FEATURE_ASK.items() if ask.search(asked)]


def unanswered_features(incoming: str, text: str) -> list[str]:
    """Características que el cliente nombró (en todos sus mensajes pendientes) y la respuesta ni
    menciona. Solo de la lista cerrada `FEATURES`."""
    asked, said = _norm(incoming), _norm(text)
    if not said.strip():
        return []
    return [
        FEATURE_LABELS.get(k, k)
        for k, ask in FEATURE_ASK.items()
        if ask.search(asked) and not re.search(FEATURES[k], said)
    ]


# Notas que se corrigen AGREGANDO una frase (`rewrite.py`): su comienzo las identifica.
FEATURE_NOTE = "El cliente preguntó por "
NEGOTIATION_NOTE = "Pidió descuento o negociar: "


def review_notes(incoming: str, text: str, state: Any, retried: bool = False) -> list[str]:
    """Lo que el borrador no cumplió (vacío = sale tal cual)."""
    t = (text or "").strip()
    if not t:
        return []
    notes: list[str] = []
    missing = unanswered_features(incoming, t)
    if missing:
        notes.append(
            FEATURE_NOTE + ", ".join(missing) + " y tu respuesta no lo menciona: "
            "respóndelo con el dato que ya trajeron las herramientas (el listado trae "
            "parking_spots y amenities; la ficha, el resto); si no está, dilo en una frase y "
            "ofrece verlo en la visita."
        )
    if (COMPLAINT_RE.search(incoming) or UPSET_RE.search(incoming)) and not APOLOGY_RE.search(t):
        notes.append(
            "El cliente está molesto: abre con una disculpa sincera y personal en una frase "
            "(«Lamento mucho la demora…») y luego di qué haces por él."
        )
    if ACK_RE.match(incoming or "") and len(t) > ACK_MAX_CHARS:
        notes.append(
            "Solo dijo «" + incoming.strip()[:20] + "»: contesta en 1 o 2 líneas y avanza UN paso "
            "(si ofreces cupos, nómbralos en una sola línea); no repitas información."
        )
    known = bool(state.properties_seen or state.shown_properties)
    # Un PRECIO (no «3 habitaciones»: habló del 303 sin su valor).
    # Tras el reintento de negociación (ya pidió el precio) no se insiste: una llamada extra basta.
    if not retried and NEGOTIATION_RE.search(incoming or "") and known and not PRICE_RE.search(t):
        notes.append(
            NEGOTIATION_NOTE + "antes de pasarlo al asesor dale el precio del inmueble y "
            "un dato que lo valga (m², ubicación, lo que destaca la ficha); no negocies tú."
        )
    # «¿sigue disponible el que te pregunté?» → «Sí, sigue disponible» sin
    # decir cuál: quien vuelve días después necesita oír de qué inmueble se habla.
    titles = [str(p.get("title") or "") for p in state.shown_properties if p.get("title")]
    if BACKREF_RE.search(incoming or "") and titles and not _names_any(t, titles):
        notes.append(
            f"Retoma nombrando el inmueble del que habla ({titles[-1]}) y su dato clave; no "
            "contestes solo «sí»."
        )
    # «en otra constructora me ofrecen… ¿por qué valen más?» → escalaba sin
    # un dato. Comparar no es negociar: se muestra el valor propio.
    # ya mostraba el valor con precios, pero cerraba con «¿cuál te llama la
    # atención?» sin proponer verlo. Quien compara decide en la visita: sin propuesta, se corrige.
    if COMPETITION_RE.search(incoming or "") and not (PRICE_RE.search(t) and VISIT_RE.search(t)):
        notes.append(
            "Compara con otra oferta: no es negociar ni algo para pasar al asesor sin más. Muestra "
            "el valor real de lo tuyo (precio, m², ubicación, lo que destaca), sin hablar de "
            "otros, y cierra proponiendo conocerlo en persona (allí se compara de verdad)."
        )
    # «¿qué diferencias tienen?» → buenas diferencias y «¿les
    # gustaría que revisemos más detalles?». Entre dos de los nuestros también se decide viéndolos.
    elif COMPARE_RE.search(incoming or "") and not VISIT_RE.search(t):
        notes.append(
            "Está comparando opciones: con las diferencias reales ya dadas, cierra proponiendo "
            "verlas en persona (allí se decide), no con otra pregunta de detalles."
        )
    return notes


# --------------------------------------------------------------------- forma: la pregunta final

QUESTION_RE = re.compile(r"¿[^?¿]*\?")
# Preguntas que CIERRAN (invitan al siguiente paso o a elegir), no las que piden un dato.
CLOSING_RE = re.compile(
    r"te\s+gustar[ií]a|te\s+(interesa|llama|parece|queda|sirve|animas)|quieres\s+que"
    r"|(lo|la|los|las)\s+(vemos|visitamos|conoces)|agendamos|cu[aá]l\s+(te|prefieres)"
    r"|qu[eé]\s+te\s+parece|dime\s+el\s+n[uú]mero|algo\s+m[aá]s|otra\s+pregunta",
    re.IGNORECASE,
)
ITEM_RE = re.compile(r"^\s*(\d{1,2}[.)]|\d️?⃣|[-•])\s+\S")


def tidy_closing(text: str) -> str:
    """UNA sola pregunta de cierre y al FINAL, en su propia línea (dueño: «una sola pregunta»).
    - Si hay dos o más preguntas de cierre, queda la última.
    - Si la pregunta de cierre va antes de un listado que termina el mensaje, pasa al final."""
    t = (text or "").strip()
    closing = [m for m in QUESTION_RE.finditer(t) if CLOSING_RE.search(m.group(0))]
    if len(closing) >= 2:
        for m in reversed(closing[:-1]):
            t = t[: m.start()] + t[m.end() :]
        t = _clean(t)
    paragraphs = [p for p in re.split(r"\n\s*\n", t) if p.strip()]
    if len(paragraphs) >= 2:
        last = paragraphs[-1].strip().split("\n")
        if last and all(ITEM_RE.match(line) for line in last):
            prev = paragraphs[-2]
            found = [m for m in QUESTION_RE.finditer(prev) if CLOSING_RE.search(m.group(0))]
            if found and not QUESTION_RE.search(paragraphs[-1]):
                q = found[-1]
                rest = _clean(prev[: q.start()] + prev[q.end() :])
                paragraphs[-2:] = [p for p in (rest, paragraphs[-1].strip(), q.group(0)) if p]
                t = "\n\n".join(p.strip() for p in paragraphs)
    return t


def _clean(t: str) -> str:
    t = re.sub(r"[ \t]+([.,!])", r"\1", t)
    t = re.sub(r"[ \t]{2,}", " ", t)
    lines = [ln.strip() for ln in t.split("\n")]
    out = re.sub(r"\n{3,}", "\n\n", "\n".join(ln for ln in lines if ln.strip(" 😊🙌✨") or not ln))
    return out.strip()


SLOT_LINE_RE = re.compile(
    r"^\s*([-•*·]|\d{1,2}[.)])\s+.*\b\d{1,2}(:\d{2})?\s*(a\.?\s?m|p\.?\s?m)", re.IGNORECASE
)


def drop_listed_slots(text: str, quick: Any) -> str:
    """Con el menú de horarios (los cupos reales como opciones), la lista de cupos del texto sobra:
    salía dos veces (viñetas + menú). Quedan la frase y la pregunta; el menú trae los cupos."""
    if quick is None or quick.menu != "offer_slots" or len(quick.options or []) < 2:
        return text
    lines = text.split("\n")
    kept = [ln for ln in lines if not SLOT_LINE_RE.match(ln)]
    if len(lines) - len(kept) < 2:
        return text
    return _clean("\n".join(kept))
