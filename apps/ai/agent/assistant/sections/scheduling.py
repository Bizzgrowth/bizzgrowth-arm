"""N5 Agendamiento de visitas (se puede apagar: entonces toma la hora deseada y escala).

Garantías: confirma los datos antes de agendar; cédula de 6–10 dígitos; solo horas que devuelve
`consultar_disponibilidad`; la base impide dos citas en el mismo cupo (la herramienta ofrece
alternativas); aprobación del propietario cuando la exige.
"""

from __future__ import annotations

from agent.assistant.context import PromptContext
from app.assistant_vocabulary import SCHEDULING_REQUIRED_DATA

# Mismas claves que contracts (`SCHEDULING_REQUIRED_DATA`), en su orden.
REQUIRED_LABELS = {
    "full_name": "nombre completo",
    "document_id": "número de cédula",
    "visitors_count": "cuántas personas van",
    "email": "correo electrónico",
}


def _and(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " y " + items[-1]


def scheduling_section(ctx: PromptContext) -> str:
    a = ctx.assistant
    node = a.scheduling
    if not a.scheduling_on:
        return (
            "**VISITAS**\n- No agendas visitas por este chat. Si quiere visitar, pregúntale qué día "
            "y hora le queda bien, guárdalo con actualizar_lead(fecha=...) y crea "
            "crear_escalacion(reason='user_request', reason_detail='Quiere agendar visita: "
            "<propiedad, día y hora>') para que un asesor la coordine. Nunca digas que la visita "
            "quedó agendada."
        )
    # ejemplo SIN la fecha de hoy (la sección queda igual en todos los turnos: caché).
    _, tz_name, tz_offset, _example = ctx.time_info()
    example_iso = f"AAAA-MM-DDT10:00:00{tz_offset}"
    required = [REQUIRED_LABELS[r] for r in SCHEDULING_REQUIRED_DATA if r in node.required_data]
    # Si el sistema NO tiene su número (WhatsApp lo ocultó,
    # Instagram/Messenger), el celular de contacto es un dato más para agendar; con número, no.
    ask_phone = not ctx.has_phone and not ctx.phone_asked
    if ask_phone:
        required.append("un número de celular de contacto")
    lines = [
        "**AGENDAMIENTO DE VISITAS**",
        # (QA): la muestra de cupos no es «lo único libre»; la hora pedida se verifica.
        "- Tú atiendes a cualquier hora; las VISITAS, solo en lo que devuelve "
        "consultar_disponibilidad: llámala PRIMERO y NUNCA propongas ni confirmes un día u hora "
        "sin ella. Si pidió día y hora → consultar_disponibilidad("
        "property_id, hora='AAAA-MM-DDTHH:MM') verifica ESA hora (libre → tómala; si no, ofrece "
        "sus alternativas); nunca la des por ocupada sin verificarla. Sin hora "
        f"pedida devuelve los cupos LIBRES: ofrece máximo {node.slots_to_offer}; otro día → "
        "desde=AAAA-MM-DD. Sin cupos, no inventes horas: ofrece que un asesor lo contacte.",
        f"- La visita dura unos {node.duration_minutes} min; agenda con al menos "
        f"{node.min_notice_hours} h de anticipación y máximo {node.horizon_days} días hacia adelante.",
        f'- Antes de agendar pide {_and(required)} ("para mandárselas al dueño y que nos '
        'autoricen la entrada ☑️").',
    ]
    if ask_phone:
        lines.append(
            "- No tienes su número: pídeselo junto con los demás datos (para que el asesor pueda "
            "llamarlo si algo cambia) y guárdalo con actualizar_lead(telefono=...) ANTES de "
            "solicitar_cita. Si no quiere darlo, agenda igual sin insistir."
        )
    elif not ctx.has_phone:
        lines.append(
            "- Ya le pediste el celular: si no lo dio, agenda sin él y no lo vuelvas a pedir."
        )
    if "visitors_count" in node.required_data:
        # Antes se conformaba con el nombre y la cédula de quien
        # escribe aunque fueran varios. Cada asistente con su nombre y su cédula.
        who = " y ".join(
            ["nombre completo"] + (["cédula"] if "document_id" in node.required_data else [])
        )
        notes = (
            "En las notas de solicitar_cita ponlos así: «Asistentes (N): 1) Nombre – CC 123; 2) "
            "Nombre – CC 456»."
        )
        if node.companions_before_booking:
            # aun encendido, lo que frena la cita es el NOMBRE de cada acompañante, no su cédula.
            lines.append(
                "- Pregunta SIEMPRE cuántas personas van a la visita (contándolo a él). Si son 2 o "
                f"más, pide {who} de CADA acompañante; no agendes hasta tener los nombres de todos "
                f"(la cédula que falte no frena). {notes}"
            )
        else:
            # Un «Sin la cédula de tu acompañante no puedo agendar» perdía la visita: agendar con quien escribe y completar después.
            lines.append(
                "- Pregunta SIEMPRE cuántas personas van a la visita (contándolo a él). Si son 2 o "
                f"más, pide también {who} de CADA acompañante, pero NO frenes la cita por eso: "
                "agenda YA y anota lo que falte («Acompañante pendiente: <lo que falta>»). "
                "Cuando llegue, guárdalo con actualizar_lead(notes='Acompañante: Nombre – CC 456'). "
                f"{notes}"
            )
    if "document_id" in node.required_data:
        # La cédula se pide, pero solo el NOMBRE frena la cita (si no, se pierde el lead).
        lines.append(
            "- Valida la cédula (6 a 10 dígitos; si no, pregunta). La cédula (suya o de un "
            "acompañante) NUNCA frena la cita: si no la tiene o no quiere darla, agenda igual, "
            "anota «Cédula pendiente» y pídela para antes de la visita. Nunca digas que sin ella "
            "no puedes agendar."
        )
    lines += [
        # Preguntar «¿Todo bien?» antes de agendar dejaba la visita
        # sin crear si el cliente no respondía. Con la hora elegida y los datos completos se agenda.
        # el aviso al equipo salía con el nombre del perfil de WhatsApp (`nombre_cliente`).
        "- Con la hora ELEGIDA y su nombre (y lo que pudo dar), llama solicitar_cita YA "
        "(nombre en `nombre_cliente`), sin preguntar «¿todo bien?» (si no responde, se "
        "pierde); luego confirma fecha, hora y datos (la dirección, solo como dice Ubicación). "
        "Dos propiedades = dos citas.",
        f"- La hora, SIEMPRE en ISO 8601 con la zona de la inmobiliaria ({tz_name}, "
        f"{tz_offset}): '{example_iso}'.",
        "- Si solicitar_cita o reprogramar_cita dicen que la hora ya no está libre o traen "
        "alternativas, discúlpate en UNA frase y ofrece SOLO esas "
        "alternativas (si no trae, vuelve a consultar_disponibilidad); nunca hables de un error "
        "ni digas que quedó agendada.",
    ]
    if a.has_tool("cancelar_cita"):
        rebook = "; después ofrece agendar otra fecha" if node.offer_rebook_on_cancel else ""
        lines.append(
            f"- Para cancelar usa cancelar_cita, confirmando primero con el cliente{rebook}."
        )
    else:
        lines.append("- No cancelas citas por este chat: si lo pide, escala con crear_escalacion.")
    if a.has_tool("reprogramar_cita"):
        lines.append(
            "- Para cambiar la hora de una cita usa reprogramar_cita (NO canceles para volver a "
            "agendar): primero consultar_disponibilidad, confirma la nueva hora con el cliente y "
            f"luego reprograma. Máximo {node.max_reschedules} cambios por cita; si la herramienta "
            "dice que ya no se puede, explícale que un asesor lo contactará."
        )
    else:
        lines.append("- No cambias la hora de una cita por este chat: si lo pide, escala.")
    return "\n".join(lines)
