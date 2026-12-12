"""El plan REAL de recordatorios de una cita, en una nota para el modelo.

La API lo calcula al agendar o reprogramar (`reminders` en la respuesta de `create-appointment` y
`reschedule-appointment`: nodo publicado, franja de la Ley 2300 y cuándo se agendó) con una
etiqueta ya en la zona de la inmobiliaria («mañana a las 7:00 a. m.»). Aquí solo se redacta: lo
omitido (agendada muy cerca, fuera de horario) NO aparece, para que el modelo no lo prometa.
"""

from __future__ import annotations

from typing import Any

WILL_SEND = {"planned", "sent"}
NONE_NOTE = (
    "Para esta cita NO saldrán recordatorios automáticos: no prometas ninguno (ni que le "
    "escribirás tú después)."
)


def _item(r: dict[str, Any], final: bool) -> str | None:
    if r.get("status") not in WILL_SEND or not r.get("label"):
        return None
    if r.get("asks_confirmation"):
        return f"{r['label']}, para que confirme si asiste (SÍ/NO)"
    return f"{r['label']}, {'recordatorio final con la dirección' if final else 'recordatorio'}"


def reminders_note(plan: Any) -> str | None:
    """Nota para el modelo (None = la API no mandó plan: no se dice nada)."""
    if not isinstance(plan, dict):
        return None
    items = [
        text
        for key, final in (("first", False), ("final", True))
        if isinstance(plan.get(key), dict) and (text := _item(plan[key], final))
    ]
    if not items:
        return NONE_NOTE
    approval = " si el propietario aprueba la visita" if plan.get("pending_approval") else ""
    return (
        f"Recordatorios de ESTA cita (los envía la inmobiliaria{approval}): "
        + "; ".join(items)
        + ". Si lo mencionas, di solo esto en lenguaje natural (p. ej. «te escribiré mañana a las "
        "7 a. m. para confirmar»): no prometas otros recordatorios ni horas fijas."
    )
