"""Pedir el número del cliente UNA sola vez cuando WhatsApp lo ocultó.

Un cliente que escribe con el número oculto (LID de WhatsApp) o con nombre de usuario (Meta)
llega sin teléfono: el asistente lo atiende igual por el chat y solo le pide el número si hace
falta (agendar o confirmar una visita, que lo llamen, que un asesor lo contacte por fuera). Para
no insistir, se mira si ya se lo pidió en lo que queda del historial.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from typing import Any


def _plain(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in nfkd if not unicodedata.combining(c))


# «¿Me compartes tu número?», «¿a qué celular te llamamos?», «déjame tu teléfono»…
# «el número de habitaciones/de la unidad/de cédula» NO es pedir el celular (falso positivo
# con Andrés: la IA creyó que ya lo había pedido y nunca lo pidió).
_NOT_PHONE = (
    r"(?!\s+de\s+(?:la\s+|el\s+|las\s+|los\s+)?"
    r"(?:habitacion|cuarto|bano|piso|parqueadero|deposito|unidad|apartamento|apto|torre|"
    r"cedula|documento|identificacion|personas|asistentes|visitantes|matricula|referencia|"
    r"metros|m2|la\s+propiedad|inmueble|cita))"
)
_ASK = re.compile(
    r"(?:tu|su|un|el|a que|al que|cual es (?:tu|su))\s+(?:numero|celular|telefono|whatsapp)"
    + _NOT_PHONE
    + r"|(?:numero|celular|telefono)\s+(?:de contacto|para (?:llamarte|llamarlo|contactarte|contactarlo))"
)

_SENTENCE = re.compile(r"[^.!?\n]*\?")


def asked_for_phone(messages: Iterable[Any]) -> bool:
    """¿Algún mensaje del asistente ya le pidió el número? (`role`/`content`, dict u objeto)."""
    for m in messages:
        role = m.get("role") if isinstance(m, dict) else getattr(m, "role", "")
        if role != "assistant":
            continue
        content = m.get("content") if isinstance(m, dict) else getattr(m, "content", "")
        text = _plain(content or "")
        # La petición debe estar en una PREGUNTA (la oración que termina en «?»), no en cualquier
        # parte de un mensaje que tenga alguna pregunta.
        if any(_ASK.search(q) for q in _SENTENCE.findall(text)):
            return True
    return False


def whatsapp_hidden_number_section(phone_asked: bool) -> str:
    """Reglas para un cliente de WhatsApp sin teléfono visible (vacío si no aplica)."""
    lines = [
        "**CANAL: WhatsApp con número oculto**",
        "- WhatsApp no te muestra el número de este cliente (escribe con el número oculto o con "
        "nombre de usuario). Lo reconoces igual y le respondes por aquí: no le comentes que no "
        "ves su número ni le pidas datos para «identificarlo».",
        "- Pídele su número de celular UNA sola vez, con naturalidad y SOLO cuando haga falta: "
        "SIEMPRE al agendar una visita (junto con los datos de la visita, ver AGENDAMIENTO), si "
        "pide que lo llamen o si un asesor debe contactarlo por fuera del chat. Si no hace "
        "falta, no lo pidas.",
        "- Cuando te lo dé, guárdalo con actualizar_lead(telefono=...). Si no quiere darlo, "
        "sigue atendiéndolo igual (la visita se puede agendar sin él) y no insistas.",
    ]
    if phone_asked:
        lines.append(
            "- Ya le pediste el número en esta conversación: NO se lo vuelvas a pedir; si lo da "
            "por su cuenta, guárdalo."
        )
    return "\n".join(lines)
