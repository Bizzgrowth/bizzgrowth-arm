"""Lo que el asesor piensa no se le escribe al cliente; la pregunta es lo último.

 (flash-lite):
-: «*(Nota interna: He presentado las opciones y ofrecido el menú de selección…)*» al final
  del mensaje al cliente.
-: «[menú enviado: Agendar visita · Hablar con un asesor]» (imitó, abreviada, la nota del
  historial; el filtro de la API solo conoce la forma completa «[menú enviado con este mensaje…]»).
-: «*(Ten en cuenta que… fuera de horario…)*» DESPUÉS de «¿Cuál quieres conocer?»: el texto
  ya no cerraba con la pregunta y el menú sumó la suya (dos preguntas de cierre).
Determinista y sin llamar al modelo: se quitan las notas internas y el paréntesis final pasa antes
de la pregunta (sin paréntesis: es parte del mensaje).
"""

from __future__ import annotations

import datetime as dt
import re
from typing import Any

# Anotaciones entre corchetes que imitan las del historial (menú, opciones, notas).
BRACKET_NOTE_RE = re.compile(
    r"\[\s*(men[uú]|opci[oó]n|opciones|nota|eligi[oó]|sistema)\b[^\]\n]*\]", re.IGNORECASE
)
# Párrafo (o línea) que es una nota para sí mismo: «(Nota interna: …)», «Nota interna: …».
INTERNAL_LINE_RE = re.compile(r"^[\s*_(]*nota\s+(interna|para\s+m[ií]|del\s+sistema)\b", re.I)
ASIDE_RE = re.compile(r"^[*_]*\((?P<body>[^()]+)\)[*_]*\.?$", re.DOTALL)


def strip_meta(text: str) -> str:
    """Sin notas internas: corchetes de menú/opciones y líneas «Nota interna…»."""
    t = BRACKET_NOTE_RE.sub("", text or "")
    lines = [ln for ln in t.split("\n") if not INTERNAL_LINE_RE.match(ln)]
    out = re.sub(r"[ \t]+\n", "\n", "\n".join(lines))
    return re.sub(r"\n{3,}", "\n\n", out).strip()


def question_last(text: str) -> str:
    """Un paréntesis aparte DESPUÉS de la pregunta final pasa antes de ella, sin paréntesis."""
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", (text or "").strip()) if p.strip()]
    if len(paragraphs) < 2:
        return text
    m = ASIDE_RE.match(paragraphs[-1])
    if not m or "?" not in paragraphs[-2] or "?" in paragraphs[-1]:
        return text
    body = m.group("body").strip()
    aside = body if body.endswith((".", "!")) else f"{body}."
    return "\n\n".join([*paragraphs[:-2], aside[0].upper() + aside[1:], paragraphs[-2]])


# «¡Hola, Camila! Qué buena pregunta.» en el cuarto mensaje
# de una conversación seguida. Saludar es para empezar (o retomar otro día), no para cada mensaje.
GREETING_RE = re.compile(
    r"^\s*¡?\s*(hola|buen[oa]s(\s+(d[ií]as|tardes|noches))?)\b[^.!?\n]{0,25}[!.]\s*", re.I
)
RECENT_HOURS = 6


def _parse(value: str | None) -> dt.datetime | None:
    try:
        d = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    return d if d.tzinfo else d.replace(tzinfo=dt.UTC)


def drop_repeat_greeting(text: str, messages: list[Any], now: dt.datetime) -> str:
    """Sin el saludo inicial si el asistente ya le escribió hace menos de RECENT_HOURS."""
    stamps = [_parse(m.created_at) for m in messages if getattr(m, "role", "") == "assistant"]
    last = max((s for s in stamps if s), default=None)
    if last is None or now - last > dt.timedelta(hours=RECENT_HOURS):
        return text
    m = GREETING_RE.match(text or "")
    rest = text[m.end() :].lstrip() if m else ""
    if not m or len(rest) < 20:
        return text
    return rest[0].upper() + rest[1:]
