"""Post-proceso de la respuesta: límite de propiedades y detección de las mostradas.

el listado es UNA lista numerada en un solo mensaje (sin 🏠 por línea); 🏠 queda para la
ficha de una propiedad. `presents_properties` reconoce ambos formatos.
"""

from __future__ import annotations

import re
from typing import Any

LIST_LINE_RE = re.compile(r"^\s*\d{1,2}[.)]\s+\S", re.MULTILINE)

PROP_MARKER = "\U0001f3e0"  # 🏠


def limit_property_sections(text: str, max_props: int) -> str:
    """Conserva el intro y como máximo `max_props` bloques que empiezan con 🏠."""
    parts = text.split(PROP_MARKER)
    if len(parts) - 1 <= max_props:
        return text
    kept = parts[: max_props + 1]
    return PROP_MARKER.join(kept).rstrip()


def mentioned_properties(text: str, properties: dict[str, dict[str, Any]]) -> list[str]:
    """IDs de las propiedades encontradas en el turno que el texto menciona (id, Ref o título)."""
    lowered = text.lower()
    found: list[str] = []
    for pid, p in properties.items():
        code = (p.get("property_code") or "").strip()
        title = (p.get("title") or "").strip().lower()
        if (
            pid in text
            or (code and code.lower() in lowered)
            or (len(title) >= 4 and title in lowered)
        ):
            found.append(pid)
    return found


def mentioned_in_order(text: str, properties: dict[str, dict[str, Any]]) -> list[str]:
    """Como `mentioned_properties`, pero en el orden en que aparecen en el texto (la lista)."""
    lowered = text.lower()
    found: list[tuple[int, str]] = []
    for pid, p in properties.items():
        code = (p.get("property_code") or "").strip().lower()
        title = (p.get("title") or "").strip().lower()
        hits = [i for i in (text.find(pid), lowered.find(code) if code else -1) if i >= 0]
        if len(title) >= 4 and title in lowered:
            hits.append(lowered.find(title))
        if hits:
            found.append((min(hits), pid))
    return [pid for _, pid in sorted(found)]


def presents_properties(text: str) -> bool:
    """¿La respuesta presenta inmuebles (ficha con 🏠 o lista numerada de 2+ líneas)?"""
    return PROP_MARKER in text or len(LIST_LINE_RE.findall(text)) >= 2
