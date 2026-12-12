"""N6 Recordatorios y confirmación: qué sabe el asistente de los avisos automáticos.

Los envía la API (política anti-spam y franja Ley 2300; ver ASISTENTE-CONFIGURABLE.md §8). CUÁLES salen y
CUÁNDO depende de cada cita (horas del nodo, franja y cuándo se agendó: una cita pedida para
mañana no recibe el de 24 h), así que el prompt no da horas fijas; la herramienta de agendar o
reprogramar devuelve `reminders_note` con el plan de ESA cita y solo eso se comunica.
"""

from __future__ import annotations

from agent.assistant.context import PromptContext


def reminders_section(ctx: PromptContext) -> str:
    a = ctx.assistant
    node = a.reminders
    if not a.scheduling_on or not a.from_block:
        # Sin bloque no se sabe si la automatización de recordatorios está activa: no se promete.
        return ""
    if not node.enabled or not (node.first_reminder or node.final_reminder):
        return (
            "**RECORDATORIOS**\n- No hay recordatorios automáticos de la visita: no los prometas "
            "ni prometas escribirle tú después."
        )
    lines = [
        "**RECORDATORIOS**",
        "- La inmobiliaria envía sola los recordatorios, pero cuáles y cuándo depende de CADA cita. "
        "Al agendar o reprogramar, la herramienta trae `reminders_note` con el plan de ESA cita: si "
        "lo mencionas, di solo eso, natural («te escribiré mañana a las 7 a. m. para confirmar»). "
        "Nunca prometas horas fijas («24 horas antes», «una hora antes»), avisos que no estén ahí "
        "ni mensajes manuales. La hora del aviso NO es la de la visita («el lunes a las 3 "
        "p. m. te estaré escribiendo» con la visita a esa hora); si dudas, «te escribimos antes "
        "de la visita para confirmar».",
    ]
    if a.has_tool("confirmar_asistencia"):
        rebook = (
            "ofrece reagendar otra fecha"
            if a.scheduling.offer_rebook_on_cancel
            else "no insistas en reagendar"
        )
        # un NO cancela la visita solo si la inmobiliaria lo eligió.
        decline = (
            "Si no va, la cita se cancela"
            if node.decline_cancels
            else "Si no va, la cita NO se cancela sola (se avisa al asesor)"
        )
        lines.append(
            '- Si una cita dice "CONFIRMACIÓN PENDIENTE" y el cliente responde si va o no (aunque '
            "lo diga con otras palabras), regístralo con confirmar_asistencia(respuesta='si'|'no'). "
            f"Si no está claro, pregúntale. {decline}: {rebook}."
        )
        if node.offer_reschedule:
            # la confirmación sale con «Sí, voy» / «Reprogramar».
            lines.append(
                "- La confirmación le llega con las opciones «Sí, voy» y «Reprogramar». Si quiere "
                "cambiar la hora (con esas u otras palabras, en cualquier idioma), no la canceles: "
                "ofrécele horarios libres y muévela con reprogramar_cita."
            )
    lines.append(
        "- Si el contexto dice que la respuesta ya quedó registrada (confirmó o no asiste), no "
        "vuelvas a registrarla: solo responde con naturalidad a lo que se registró."
    )
    return "\n".join(lines)
