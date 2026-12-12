"""Cómo se CORRIGE el borrador cuando la revisión (`review.py`) encuentra algo.

Dos modos, como lo haría un buen asesor:
- COMPLEMENTO: si solo falta un dato (una característica que pidió, el precio antes de
  pasar la negociación), no se rehace el mensaje: el modelo escribe SOLO la frase que falta y el
  motor la inserta (antes de la pregunta final, o tras el primer párrafo).: la
  reescritura entera de estos casos se descartaba (piscina, administración, parqueadero, descuento:
  `reescrita=False`) y el cliente se quedaba sin el dato.
- REESCRITURA: lo demás (tono, longitud, retomar, comparar) pide el mensaje entero de nuevo, con
  guardas para no dejar al cliente peor que el borrador.
Siempre UNA llamada sin herramientas (nada se ejecuta dos veces) sobre la conversación del turno.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from typing import Any

from google.genai import types

from agent.engine.review import (
    FEATURE_NOTE,
    FEATURES,
    ITEM_RE,
    NEGOTIATION_NOTE,
    PRICE_RE,
    QUESTION_RE,
    _norm,
)
from agent.replies import presents_properties

logger = logging.getLogger(__name__)

# con la revisión como mensaje del USUARIO, el modelo la tomó como un
# reclamo del cliente («¡Tienes toda la razón, qué pena el detalle!») y reescribió solo lo que
# faltaba. Ahora va al SISTEMA del turno, con el borrador como dato, y la conversación sigue igual:
# el modelo escribe la respuesta al cliente como el siguiente mensaje natural.
REVIEW_NOTE = (
    "\n\n**REVISIÓN INTERNA DE TU BORRADOR** (el cliente no la ve; nunca la menciones). Ibas a "
    "enviar este borrador (es TODO tu mensaje, también lo que escribiste antes de usar las "
    "herramientas; el cliente aún no ha visto nada):\n<<<\n{draft}\n>>>\nFalla en esto: {notes}\n"
    "Escribe AHORA el mensaje ENTERO de nuevo, de principio a fin: conserva lo que estaba bien "
    "(cada dato, enlace y el listado) y corrige solo eso. No te disculpes por el borrador."
)
# la revisión devolvió solo «9:00 a. m. / 10:30 a. m. / 12:00 p. m.»
# (creyó que lo demás ya se había enviado). Si la reescritura pierde el listado o se queda en
# menos de la mitad (salvo que se pidió acortar), sale el borrador.
SHRINK_LIMIT = 0.5

ADDENDUM_NOTE = (
    "\n\n**REVISIÓN INTERNA DE TU BORRADOR** (el cliente no la ve; nunca la menciones). Tu "
    "borrador (el cliente aún no lo ha visto):\n<<<\n{draft}\n>>>\n{notes}\nEscribe SOLO la frase "
    "(1 o 2, sin saludo, sin disculpas y sin pregunta) que responde eso con el dato real; se "
    "agrega a tu borrador."
)
ADDENDUM_MAX = 400


def _names_feature(text: str) -> bool:
    said = _norm(text)
    return any(re.search(rx, said) for rx in FEATURES.values())


def _has_price(text: str) -> bool:
    return bool(PRICE_RE.search(text))


# Notas que se corrigen AGREGANDO una frase, y lo que esa frase debe traer.
COMPLEMENTS: dict[str, Callable[[str], bool]] = {
    FEATURE_NOTE: _names_feature,
    NEGOTIATION_NOTE: _has_price,
}


def _kind(note: str) -> str | None:
    return next((k for k in COMPLEMENTS if note.startswith(k)), None)


def _text_of(resp: Any) -> str:
    cands = getattr(resp, "candidates", None) or []
    parts = (cands[0].content.parts or []) if cands and cands[0].content else []
    return "".join(
        p.text for p in parts if getattr(p, "text", None) and not getattr(p, "thought", False)
    ).strip()


def insert_addition(draft: str, addition: str) -> str:
    """Antes de la pregunta final (último párrafo con «?»); si no la hay, tras el primer párrafo."""
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", draft.strip()) if p.strip()]
    last = paragraphs[-1] if paragraphs else ""
    if len(paragraphs) >= 2 and "?" in last and not ITEM_RE.match(last):
        return "\n\n".join([*paragraphs[:-1], addition, last])
    if len(paragraphs) >= 2:
        return "\n\n".join([paragraphs[0], addition, *paragraphs[1:]])
    return f"{draft.strip()}\n\n{addition}"


async def _complete(
    generate: Any, transcript: list[types.Content], draft: str, notes: list[str]
) -> str:
    extra = ADDENDUM_NOTE.replace("{draft}", draft).replace("{notes}", " ".join(notes))
    text = QUESTION_RE.sub("", _text_of(await generate(list(transcript), extra))).strip()
    # Corta, sin pregunta propia (la del borrador cierra) y con lo que faltaba; si no, el borrador.
    checks = [COMPLEMENTS[k](text) for k in {_kind(n) for n in notes} if k]
    if not text or len(text) > ADDENDUM_MAX or not all(checks):
        logger.info("complemento descartado: largo=%d trae_lo_que_faltaba=%s", len(text), checks)
        return draft
    return insert_addition(draft, text)


async def revise(
    generate: Any, transcript: list[types.Content], draft: str, notes: list[str]
) -> str:
    """Una llamada SIN herramientas sobre la conversación del turno (herramientas incluidas) con el
    borrador y las notas en el sistema. `generate(contents, extra)` es `_generate` del motor con el
    sistema del turno + `extra` y sus plazos."""
    if not transcript:
        return draft
    if all(_kind(n) for n in notes):
        return await _complete(generate, transcript, draft, notes)
    extra = REVIEW_NOTE.replace("{draft}", draft).replace("{notes}", " ".join(notes))
    text = _text_of(await generate(list(transcript), extra))
    if not text:
        logger.info("revisión descartada: sin texto")
        return draft
    shorten = any("1 o 2 líneas" in n for n in notes)
    lost_list = presents_properties(draft) and not presents_properties(text)
    if lost_list or (not shorten and len(text) < SHRINK_LIMIT * len(draft)):
        logger.info(
            "revisión descartada: perdió_listado=%s largo=%d/%d", lost_list, len(text), len(draft)
        )
        return draft
    return text
