"""Lo que el modelo escribe JUNTO a una llamada de herramienta también es su respuesta.

Campaña final (×2,, con los dos modelos): Gemini a veces devuelve en la MISMA
ronda el texto para el cliente (el listado, la ficha) y la llamada a `ofrecer_opciones` o a otra
herramienta. El bucle solo tomaba el texto de la ÚLTIMA ronda, así que el listado se perdía; el
modelo, que sí lo ve en su historial como dicho, cerraba con «Recuerda que también puedes ver más
en el catálogo», «(El menú de opciones aparecerá en un momento)» o pedía `sin_respuesta` («Ya
presenté las opciones»). El cliente recibía una respuesta vacía.

Regla: la respuesta del turno es lo escrito en todas las rondas, en orden, sin repetir párrafos
ni la presentación de inmuebles (si la última ronda vuelve a presentarlos, manda esa) y sin
frases de «déjame revisar» (el núcleo ya prohíbe narrar el proceso).
"""

from __future__ import annotations

import re
import unicodedata

from agent.replies import presents_properties

NARRATION_RE = re.compile(
    r"^\W*(d[eé]jame|perm[ií]teme|voy a (buscar|revisar|consultar|mirar|verificar)|un momento"
    r"|ya (te )?(busco|reviso|consulto)|estoy (buscando|revisando|consultando))\b",
    re.IGNORECASE,
)
NARRATION_MAX = 120
# «permíteme consultarlo ahora mismo…» en medio del texto escrito antes de
# la herramienta (la respuesta ya trae el dato): ese párrafo no sale.
NARRATION_ANY_RE = re.compile(
    r"\b(d[eé]jame|perm[ií]teme)\s+(revisar|consultar|verificar|mirar|buscar|confirmar)\w*"
    r"|\bvoy\s+a\s+(buscar|revisar|consultar|verificar)\w*|\bun\s+momento\b",
    re.IGNORECASE,
)
# tras un texto que ya cerraba con su pregunta, la última ronda solo dijo
# «Entendido, quedo atento a saber cuál te gustó…»: relleno sin dato ni pregunta, no sale.
FILLER_MAX = 140


def _key(paragraph: str) -> str:
    s = unicodedata.normalize("NFKD", paragraph.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


REWRITE_OVERLAP = 0.4


def _words(text: str) -> set[str]:
    return {w for w in _key(text).split() if len(w) >= 4}


def _overlap(earlier: str, final: str) -> float:
    """Parte de las palabras del párrafo principal (el más largo) de `earlier` que el final repite
    (0 = nada, 1 = todas)."""
    main = max(_paragraphs(earlier), key=len, default="")
    a, b = _words(main), _words(final)
    return len(a & b) / len(a) if a else 0.0


def _filler(text: str) -> bool:
    """Corto, sin cifras, sin enlace y sin pregunta: no agrega nada a lo ya dicho."""
    t = text.strip()
    return bool(t) and len(t) <= FILLER_MAX and not re.search(r"[\d?¿]|https?://", t)


def _paragraphs(text: str) -> list[str]:
    return [p.strip() for p in re.split(r"\n\s*\n", text or "") if p.strip()]


def join_said(said: list[str], final: str) -> str:
    """Une lo escrito en las rondas con llamadas (`said`) y el texto final, sin repetir."""
    final = (final or "").strip()
    earlier = [
        s.strip()
        for s in said
        if s and s.strip() and not (len(s.strip()) <= NARRATION_MAX and NARRATION_RE.search(s))
    ]
    if not earlier:
        return final
    if final and presents_properties(final):
        # La última ronda volvió a presentar los inmuebles: esa versión manda.
        earlier = [s for s in earlier if not presents_properties(s)]
    # «Ya mismo estoy escalando…» junto a crear_escalacion y luego la versión
    # completa «Lamento mucho… ya escalé…»: si el final DICE LO MISMO con otras palabras, es una
    # reescritura y manda el final (si no, se juntan:, el final era solo «Recuerda… catálogo»).
    earlier = [s for s in earlier if _overlap(s, final) < REWRITE_OVERLAP]
    if earlier and "?" in earlier[-1][-80:] and _filler(final):
        final = ""
    final_key = _key(final)
    out: list[str] = []
    seen: set[str] = set()
    pieces = [*earlier, final]
    for i, piece in enumerate(pieces):
        last = i == len(pieces) - 1
        for p in _paragraphs(piece):
            k = _key(p)
            if not k or k in seen:
                continue
            if not last and len(k) >= 20 and k in final_key:
                continue  # el texto final ya lo dice
            if not last and NARRATION_ANY_RE.search(p) and len(p) <= NARRATION_MAX:
                continue  # «permíteme consultarlo…»: narra el proceso
            seen.add(k)
            out.append(p)
    return "\n\n".join(out)
