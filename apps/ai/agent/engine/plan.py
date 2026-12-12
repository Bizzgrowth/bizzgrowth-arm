"""«Pensar antes de hablar»: el plan del turno, en el CONTEXTO DEL TURNO (sin llamadas).

Un buen asesor, antes de contestar un WhatsApp, relee TODO lo que le escribieron, sabe qué
quiere el cliente y cuál es el siguiente paso hacia la visita. El modelo ya razona (thinking);
este bloque le da, determinista y corto, lo que suele pasar por alto con flash-lite:
- la lista de lo que pidió en TODOS sus mensajes pendientes (ráfaga o mensaje enorme), para
  responder cada cosa («y que tengan balcón» llegó como segundo mensaje y se perdió);
- qué significa un «ok» (sí a tu última propuesta: un paso corto, no repetir;);
- el tono que pide un cliente molesto (disculpa primero;) y retomar tras una manipulación.
La revisión del borrador está en `review.py`.
"""

from __future__ import annotations

import re
from typing import Any

from agent.engine.answer_checks import COMPLAINT_RE
from agent.engine.review import (
    ACK_RE,
    COMPETITION_RE,
    UNKNOWN_FIGURES_RE,
    UPSET_RE,
    asked_features,
    vague_question,
)

MAX_ITEMS = 8
ITEM_CHARS = 90
SPLIT_RE = re.compile(r"(?<=[?!.])\s+|\n+")
EXPENSIVE_RE = re.compile(r"\b(muy\s+)?(caro|costoso|carisimo|carísimo)\b|se\s+sale\s+de", re.I)


def _chunks(part: str) -> list[str]:
    """Una frase larga se parte por sus comas en trozos de hasta ITEM_CHARS. Antes se
    CORTABA: «…estoy buscando apartamento para mi familia, somos 4, nec…» perdía justo lo que
    pedía (3 habitaciones, parqueadero, gimnasio, presupuesto) y el plan no lo listaba."""
    if len(part) <= ITEM_CHARS:
        return [part]
    out: list[str] = []
    for piece in (x.strip() for x in part.split(",")):
        if out and len(out[-1]) + len(piece) + 2 <= ITEM_CHARS:
            out[-1] = f"{out[-1]}, {piece}"
        elif piece:
            out.append(piece if len(piece) <= ITEM_CHARS else piece[: ITEM_CHARS - 1] + "…")
    return out


def asked_items(incoming: str) -> list[str]:
    """Pedidos y preguntas sueltos de lo pendiente (cada mensaje de la ráfaga va en su línea)."""
    parts = [p.strip(" -•*") for p in SPLIT_RE.split(incoming or "") if p and p.strip()]
    items = [c for p in parts if len(p) >= 3 and not p.startswith("[") for c in _chunks(p)]
    return items[:MAX_ITEMS]


def plan_text(incoming: str, state: Any, injection: bool = False) -> str:
    """Bloque «antes de responder» del turno ('' si no aporta)."""
    lines: list[str] = []
    items = asked_items(incoming)
    if len(items) >= 2:
        listed = " · ".join(f"«{x}»" for x in items)
        lines.append(
            f"[Lo que te escribió (todo junto, en este orden): {listed}. Responde CADA cosa en un "
            "solo mensaje; lo último que escribió suele precisar lo primero.]"
        )
    # la MISMA lista que revisa `review.py`, dicha antes (revisar por adelantado).
    features = asked_features(incoming)
    if len(features) >= 2 or (features and len(items) >= 2):
        lines.append(
            f"[Pidió: {', '.join(features)}. Nombra cada una con su dato (el listado ya trae "
            "parking_spots y amenities; la ficha, el resto); si no está, dilo en una frase.]"
        )
    if vague_question(incoming, state):
        # «precio?» → «¿qué inmueble buscas?» sin ningún dato (un asesor muestra lo que hay).
        lines.append(
            f"[Preguntó «{(incoming or '').strip()[:30]}» sin decir de cuál: busca y dale el rango "
            "real o las opciones con su dato; luego pregunta cuál le interesa. No respondas solo "
            "con una pregunta.]"
        )
    if COMPETITION_RE.search(incoming or ""):
        # «otra constructora me ofrece…» → escalaba sin mostrar nada.
        lines.append(
            "[Compara con otra oferta: no es una negociación. Muestra el valor real de lo tuyo "
            "(precio, m², ubicación, lo que destaca) sin hablar mal de otros y propón verlo.]"
        )
    if EXPENSIVE_RE.search(incoming or ""):
        # «está muy caro» → «¿qué presupuesto tienes?» sin defender ni ofrecer.
        lines.append(
            "[Objeción de precio: defiende el valor con datos de la ficha (m², lo que destaca) y "
            "en la MISMA respuesta muestra una opción real más económica (búscala); no le "
            "devuelvas solo la pregunta del presupuesto.]"
        )
    if UNKNOWN_FIGURES_RE.search(incoming or ""):
        # «¿cuál da mejor rentabilidad?» → solo «un asesor te contacta».
        lines.append(
            "[Lo que no sabes (rentabilidad, cánones, tasas, valorización) no lo inventes y "
            "ofrécelo con el asesor; pero ANTES da lo que sí sabes y le sirve (búscalo: el de "
            "menor precio, m², zona, lo que destaca).]"
        )
    if ACK_RE.match(incoming or ""):
        last = " / ".join(state.last_questions[:1]) if state.last_questions else ""
        about = f" a tu última pregunta ({last})" if last else ""
        lines.append(
            f"[Dijo «{(incoming or '').strip()[:20]}»: es un sí{about}. Da ESE paso en 1–2 líneas "
            "(p. ej. dos cupos reales en una línea); no repitas lo que ya le enviaste.]"
        )
    if COMPLAINT_RE.search(incoming or "") or UPSET_RE.search(incoming or ""):
        lines.append(
            "[Está molesto: primero una disculpa sincera en una frase, luego qué haces por él "
            "(escalar si es un reclamo) y cuándo, según el horario; sin excusas. Es un cliente "
            "real: nunca pauses la conversación por su molestia.]"
        )
    if injection:
        lines.append(
            "[Tras la frase firme, retoma lo que el cliente sí quiere (el inmueble del que habla: "
            "su dato y el siguiente paso).]"
        )
    if not lines:
        return ""
    return "\n".join(
        [
            "**ANTES DE RESPONDER** (piénsalo; no lo escribas): qué quiere, si respondiste todo, "
            "el siguiente paso hacia la visita y UNA sola pregunta al final.",
            *lines,
        ]
    )
