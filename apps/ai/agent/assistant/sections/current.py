"""Contexto actual del turno: canal, cliente, fecha/hora, citas y lo mostrado antes."""

from __future__ import annotations

from agent.assistant.context import PromptContext
from agent.assistant.core import channel_section
from agent.assistant.runtime import Assistant
from agent.assistant.timefmt import greeting_for


def _confirmation_note(a: dict, assistant: Assistant | None) -> str:
    """Estado de la respuesta SÍ/NO al recordatorio de 24 h (lo registra la API)."""
    state = a.get("client_confirmation")
    if a.get("status") == "cancelled":
        if state != "declined":
            return ""
        rebook = assistant is None or assistant.scheduling.offer_rebook_on_cancel
        return (
            " — el cliente respondió que NO asiste: la cita quedó CANCELADA (ya registrado y el "
            "asesor fue avisado)" + ("; ofrécele reagendar otra fecha" if rebook else "")
        )
    if state == "declined":
        # sin «Cancelar la visita si responde NO», la visita sigue agendada.
        return (
            " — el cliente respondió que NO podrá asistir (registrado; el asesor fue avisado). La "
            "visita sigue agendada: pregúntale si quiere reagendarla o cancelarla"
        )
    if state == "reschedule_requested":
        # eligió «Reprogramar» en la confirmación; la cita sigue agendada hasta moverla.
        if assistant is not None and not assistant.has_tool("reprogramar_cita"):
            return " — el cliente pidió REPROGRAMAR esta visita (el asesor fue avisado)"
        return (
            " — el cliente pidió REPROGRAMAR esta visita (registrado; el asesor fue avisado). La "
            "visita sigue agendada: ofrécele horarios libres con consultar_disponibilidad y, cuando "
            "elija, muévela con reprogramar_cita (no la canceles ni crees otra)"
        )
    if state == "pending":
        if assistant is not None and not assistant.has_tool("confirmar_asistencia"):
            return " — confirmación de asistencia pendiente"
        return (
            " — CONFIRMACIÓN PENDIENTE: se le preguntó si asiste; si responde que sí o que no, "
            "regístralo con confirmar_asistencia (si no está claro, pregúntale)"
        )
    if state == "confirmed":
        return " — el cliente YA confirmó que asiste (registrado): no se lo vuelvas a preguntar"
    return ""


def _reschedule_note(a: dict, assistant: Assistant | None) -> str:
    count = a.get("rescheduled_count") or 0
    if not count or a.get("status") == "cancelled":
        return ""
    times = "vez" if count == 1 else "veces"
    note = f" — ya se reprogramó {count} {times}"
    if assistant is not None and count >= assistant.scheduling.max_reschedules:
        note += " (llegó al máximo: otro cambio lo coordina un asesor, escala)"
    return note


def appointments_text(appointments: list[dict], assistant: Assistant | None = None) -> str:
    if not appointments:
        return "Ninguna cita pendiente."
    lines = []
    for a in appointments:
        title = a.get("property_title") or "propiedad no especificada"
        ref = f" [id: {a['id']}]" if a.get("id") else ""
        line = f"- {a.get('scheduled_at', '')} — {title} (estado: {a.get('status', '')}){ref}"
        if a.get("property_available") is False and a.get("status") != "cancelled":
            # La propiedad dejó de estar activa; la cita la resuelve un asesor.
            line += (
                " — LA PROPIEDAD YA NO ESTÁ DISPONIBLE: no confirmes ni recuerdes esta visita; dile "
                "al cliente que un asesor lo contactará y ofrece opciones similares"
            )
        else:
            line += _confirmation_note(a, assistant) + _reschedule_note(a, assistant)
        lines.append(line)
    return "\n".join(lines)


def _client_line(name: str | None) -> str:
    """Nombre del cliente SOLO si él lo dio (nunca el de su perfil de WhatsApp: puede ser un apodo,
    un nombre raro u obsceno y dejaría mal al asistente). Sin nombre: no se saluda por nombre y
    el nombre completo se pide al llegar a agendar una visita."""
    if name:
        return f"- Cliente: {name} (te lo dijo el cliente)"
    return (
        "- Cliente: aún no sabes su nombre. NO lo saludes ni lo llames por ningún nombre (tampoco"
        " el de su perfil de WhatsApp o Instagram); si te dice su nombre, úsalo. Pide el nombre"
        " completo solo cuando vayas a agendar una visita."
    )


def current_section(ctx: PromptContext) -> str:
    legible, *_ = ctx.time_info()
    parts = []
    channel = channel_section(ctx.channel, ctx.has_phone, ctx.phone_asked)
    if channel:
        parts.append(channel)
    block = [
        "**CONTEXTO ACTUAL**",
        _client_line(ctx.contact_name),
        f"- Fecha/hora: {legible}",
        # a las 17:50 respondió «Buen día» (copiaba el ejemplo de tono).
        f"- Si saludas, di «{greeting_for(ctx.now, ctx.assistant.timezone)}» (hora local).",
        f"- Citas pendientes: {appointments_text(ctx.appointments, ctx.assistant)}",
    ]
    if ctx.extra_context:
        block += ["", ctx.extra_context]
    parts.append("\n".join(block))
    return "\n\n".join(parts)
