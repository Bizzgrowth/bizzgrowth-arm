"""N2 Horario de atención (obligatorio). Adaptado de `presentation.py` (rama de rescate).

El asistente responde 24/7; el horario es el del EQUIPO HUMANO y define qué se promete al escalar.
Si la API manda `open_now` (calculado con festivos en `business-days.ts`) manda ese dato; si no,
se calcula con el horario y los días cerrados recibidos. Garantía: fuera de horario nunca promete
un contacto humano inmediato.
"""

from __future__ import annotations

import datetime as dt

from agent.assistant.context import PromptContext
from agent.assistant.timefmt import DIAS
from app.assistant_schemas import WorkingHoursIn

# 0=domingo … 6=sábado (como el panel y `workingHoursSchema`).
DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"]


def _minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _js_weekday(day: dt.datetime) -> int:
    return (day.weekday() + 1) % 7


def _is_open_day(day: dt.datetime, wh: WorkingHoursIn, closed: set[str]) -> bool:
    return _js_weekday(day) in wh.days and day.date().isoformat() not in closed


def is_open(local: dt.datetime, wh: WorkingHoursIn, closed: set[str]) -> bool:
    minute = local.hour * 60 + local.minute
    return _is_open_day(local, wh, closed) and _minutes(wh.start) <= minute < _minutes(wh.end)


def next_opening(local: dt.datetime, wh: WorkingHoursIn, closed: set[str]) -> dt.datetime | None:
    start = _minutes(wh.start)
    for offset in range(0, 15):
        day = local + dt.timedelta(days=offset)
        if not _is_open_day(day, wh, closed):
            continue
        opening = day.replace(hour=start // 60, minute=start % 60, second=0, microsecond=0)
        if opening > local:
            return opening
    return None


def when_text(local: dt.datetime, nxt: dt.datetime | None) -> str:
    if nxt is None:
        return "en el próximo horario de atención"
    days = (nxt.date() - local.date()).days
    day = "hoy" if days == 0 else "mañana" if days == 1 else f"el {DIAS[nxt.weekday()]}"
    return f"{day} desde las {nxt:%H:%M}"


def days_label(days: list[int]) -> str:
    ordered = sorted({d for d in days if 0 <= d <= 6}, key=lambda d: (d + 6) % 7)
    return ", ".join(DAY_NAMES[d] for d in ordered)


def hours_section(ctx: PromptContext) -> str:
    """Parte ESTÁTICA (horario y reglas para dentro y fuera de horario): va en el prefijo."""
    a = ctx.assistant
    node = a.hours
    wh = a.working_hours
    lines = ["**HORARIO DEL EQUIPO HUMANO** (tú respondes a cualquier hora)"]
    if wh is None or not wh.days:
        lines.append(
            "- Si las instrucciones adicionales de la inmobiliaria dan el horario del equipo, "
            "compáralo con la Fecha/hora del CONTEXTO ACTUAL: fuera de ese horario, al escalar di "
            'cuándo atiende el equipo y nunca prometas "en breve", "en unos minutos" ni "hoy '
            'mismo". Si no lo conoces, di que un asesor lo contactará lo antes posible, sin '
            "prometer una hora."
        )
        return "\n".join(lines)
    lines += [
        f"- El equipo de {ctx.tenant} atiende {days_label(wh.days)} de {wh.start} a {wh.end} "
        "(hora local)" + (", salvo festivos." if node.holidays_closed else "."),
        "- El CONTEXTO DEL TURNO dice si el equipo está en horario ahora. En horario: si escalas, "
        "un asesor lo contacta en breve. Fuera de horario: sigue atendiendo tú todo lo que "
        "puedas; si escalas o pide una persona, dile cuándo le escribe un asesor (lo dice el "
        'contexto) y nunca prometas "en breve", "en unos minutos", "hoy mismo" ni una llamada '
        "inmediata.",
    ]
    if node.after_hours_mode == "answer_and_escalate_now":
        lines.append(
            "- Fuera de horario, si necesita a una persona, crea la escalación de una vez (el "
            "equipo la verá al abrir)."
        )
    if a.after_hours_guide:
        lines.append(f'- Guía de la inmobiliaria para fuera de horario: "{a.after_hours_guide}"')
    return "\n".join(lines)


def hours_now_section(ctx: PromptContext) -> str:
    """Parte VARIABLE (¿está el equipo en horario ahora?): va en el contexto del turno."""
    a = ctx.assistant
    node = a.hours
    wh = a.working_hours
    if wh is None or not wh.days:
        return ""
    local = ctx.local_now
    closed = set(node.closed_dates) if node.holidays_closed else set()
    open_now = node.open_now if node.open_now is not None else is_open(local, wh, closed)
    if open_now:
        return "- Equipo humano: ahora ESTÁ en horario."
    when = when_text(local, next_opening(local, wh, closed))
    return f"- Equipo humano: ahora está FUERA de horario; si escalas, un asesor le escribe {when}."
