"""Limpieza de los textos que escribe la inmobiliaria antes de ponerlos en el prompt.

Nunca se pasan por `str.format` (las llaves quedan literales) y los límites del contrato se
aplican con aviso: lo recortado queda en `warnings` (nunca un corte silencioso).
"""

from __future__ import annotations

import re

ELLIPSIS = " […]"
# Marcas con las que se delimitan las instrucciones de la inmobiliaria: si el texto las trae, se
# neutralizan para que no pueda "cerrar" su bloque y escribir fuera de él.
FENCE_OPEN = "<<<INSTRUCCIONES_INMOBILIARIA>>>"
FENCE_CLOSE = "<<<FIN_INSTRUCCIONES_INMOBILIARIA>>>"
_FENCE_RE = re.compile(r"<{2,}|>{2,}")
_HEADER_RE = re.compile(r"\*\*+")


def truncate(text: str, limit: int) -> str:
    return text[:limit].rstrip() + ELLIPSIS if len(text) > limit else text


def one_line(text: str | None) -> str:
    """Texto corto en una sola línea (sin saltos ni espacios repetidos)."""
    return " ".join((text or "").split())


def clip(
    text: str | None, limit: int, label: str, warnings: list[str], *, multiline: bool = False
) -> str:
    """Limpia y recorta al límite del contrato; si recorta, lo avisa en `warnings`."""
    raw = (text or "").strip()
    if multiline:
        raw = "\n".join(line.rstrip() for line in raw.splitlines()).strip()
    else:
        raw = one_line(raw)
    if len(raw) > limit:
        warnings.append(f"{label}: {len(raw)} caracteres, se recortó al límite de {limit}")
        return truncate(raw, limit)
    return raw


def neutralize(text: str) -> str:
    """Quita lo que permitiría imitar la estructura del prompt (marcas de bloque y negritas de
    encabezado). El contenido sigue llegando completo como DATOS de la inmobiliaria."""
    return _HEADER_RE.sub("", _FENCE_RE.sub("", text))


def safe_url(url: str | None) -> str | None:
    """Solo URL http(s) sin espacios (lo demás no se comparte con el cliente)."""
    value = (url or "").strip()
    if not value or any(c.isspace() for c in value):
        return None
    if not re.match(r"^https?://[^\s/$.?#][^\s]*$", value, re.IGNORECASE):
        return None
    return value.rstrip("/")
