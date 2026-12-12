"""Si la visita quedó CONFIRMADA o pendiente de que el asesor la confirme, en una nota.

La API decide el estado al agendar o reprogramar (con «Confirmar automáticamente» en el nodo
Agendamiento nace confirmada; sin él queda agendada; al reprogramar desde el chat una visita
confirmada vuelve a quedar pendiente, porque la confirmación era para la hora anterior). Aquí solo
se redacta para que el modelo no diga «confirmada» cuando no lo está.
"""

from __future__ import annotations

CONFIRMED = (
    "La visita quedó CONFIRMADA (la agenda validó el horario): puedes decirle que está confirmada."
)
PENDING = "La visita quedó AGENDADA y un asesor la confirmará: no digas que está confirmada."
RECONFIRM = (
    "La nueva hora quedó AGENDADA y un asesor debe volver a confirmarla (la confirmación de antes "
    "era para la hora anterior): no digas que está confirmada."
)


def confirmation_note(status: object, previous_status: object = None) -> str | None:
    """Nota para el modelo (None = pendiente del propietario u otro estado: ya hay otro mensaje)."""
    if status == "confirmed":
        return CONFIRMED
    if status == "scheduled":
        return RECONFIRM if previous_status == "confirmed" else PENDING
    return None
