"""Pistas deterministas del turno para el CONTEXTO DEL TURNO del prompt.

- Última lista NUMERADA mostrada (`context.shown_list`): para resolver «el primero», «el 3», «el
  último», «el de 73 m²» sin volver a buscar, y para no reenviar la misma lista entera.
- No repetirse: la última pregunta del asistente (no se repite igual en el mensaje siguiente) y si
  ya prometió «te aviso apenas entre algo» (solo una vez por conversación).
El saludo por hora local vive en `agent/assistant/timefmt.py` (`greeting_for`).
"""

from __future__ import annotations

import datetime as dt
import re
from typing import Any

USER_ROLES_LOWER = {"user", "cliente", "client"}
QUESTION_RE = re.compile(r"[^.!?¡¿\n]*\?")
PROMISE_RE = re.compile(
    r"te (aviso|avisar[ée]|escribo|cuento) (apenas|cuando|en cuanto)|apenas (entre|llegue)",
    re.IGNORECASE,
)
MAX_QUESTION_CHARS = 160


def last_assistant_questions(messages: list[Any]) -> list[str]:
    """Preguntas del ÚLTIMO mensaje del asistente (si el último es del asistente o del cliente)."""
    for m in reversed(messages):
        role = str(getattr(m, "role", "")).lower()
        if role in USER_ROLES_LOWER or role == "system":
            continue
        text = str(getattr(m, "content", "") or "")
        found = [q.strip(" ¿¡*_-") for q in QUESTION_RE.findall(text)]
        return [f"¿{q[:MAX_QUESTION_CHARS]}" if not q.startswith("¿") else q for q in found if q]
    return []


def promised_notify(messages: list[Any]) -> bool:
    return any(
        str(getattr(m, "role", "")).lower() not in USER_ROLES_LOWER
        and PROMISE_RE.search(str(getattr(m, "content", "") or ""))
        for m in messages
    )


def _minutes_ago(at: str | None, now: str | None) -> int | None:
    if not at or not now:
        return None
    try:
        a = dt.datetime.fromisoformat(at.replace("Z", "+00:00"))
        n = dt.datetime.fromisoformat(now.replace("Z", "+00:00"))
    except ValueError:
        return None
    if a.tzinfo is None or n.tzinfo is None:
        return None
    return max(0, int((n - a).total_seconds() // 60))


def _number(value: Any) -> float | None:
    try:
        return float(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _money(value: Any) -> str | None:
    if isinstance(value, int | float) and value > 0:
        return f"${value:,.0f}".replace(",", ".")
    return None


def shown_list_text(state: Any) -> str:
    """«Última lista mostrada» con la posición, el id y los datos para reconocer cada inmueble."""
    shown = state.shown_list or {}
    ids = [i for i in shown.get("ids") or [] if i]
    if not ids:
        return ""
    by_id = {str(p.get("id")): p for p in state.shown_properties if p.get("id")}
    ago = _minutes_ago(shown.get("at"), state.now)
    when = f" hace {ago} min" if ago is not None and ago < 24 * 60 else ""
    lines = [
        f"[Última lista numerada que le mostraste{when}. Si dice «el primero», «el 3», «el "
        "último» o lo describe («el de 73 m²»), es de ESTA lista: usa su id con ver_propiedad. "
        "No la vuelvas a enviar entera; si pide más, ofrece el catálogo o una búsqueda nueva:]"
    ]
    for n, pid in enumerate(ids, 1):
        p = by_id.get(pid, {})
        parts = [str(p.get("title") or "Inmueble")]
        price = _money(p.get("price")) or _money(p.get("rent_price"))
        if price:
            parts.append(price)
        area = _number(p.get("total_area"))
        if area:
            parts.append(f"{area:g} m²")
        if p.get("bedrooms"):
            parts.append(f"{p['bedrooms']} hab")
        if p.get("zone"):
            parts.append(str(p["zone"]))
        lines.append(f"{n}. {' · '.join(parts)} [id: {pid}]")
    total = shown.get("total")
    if isinstance(total, int) and total > len(ids):
        link = shown.get("catalog_url") or "sin enlace"
        lines.append(f"(hay {total} en total; el resto en el catálogo: {link})")
    return "\n".join(lines)


def no_repeat_text(state: Any) -> str:
    lines = []
    if state.last_questions:
        quoted = " / ".join(f"«{q}»" for q in state.last_questions[:2])
        lines.append(
            f"[Tu último mensaje ya preguntó {quoted}: NO repitas la misma pregunta. Si no la "
            "respondió, avanza con lo que sabes (muestra opciones reales) o pregunta otra cosa.]"
        )
    if state.promised_notify:
        lines.append(
            "[Ya le dijiste que le avisas cuando entre algo: NO lo vuelvas a decir; ofrece lo que "
            "sí hay en el inventario.]"
        )
    return "\n".join(lines)
