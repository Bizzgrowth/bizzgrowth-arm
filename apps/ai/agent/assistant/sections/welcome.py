"""N1 Bienvenida y presentación (obligatorio). Adaptado de `presentation.py` (rama de rescate).

El saludo de la inmobiliaria es una GUÍA, no un texto fijo: en el primer contacto el asistente se
presenta con ese nombre y tono y, si el cliente ya preguntó algo, responde en el mismo mensaje.
Garantías: se presenta una sola vez; no repite el aviso de privacidad que la API ya envió.
"""

from __future__ import annotations

from agent.assistant.context import PromptContext


def welcome_section(ctx: PromptContext) -> str:
    a = ctx.assistant
    who = ctx.identity
    lines = ["**BIENVENIDA Y PRESENTACIÓN**"]
    if not a.assistant_name:
        lines.append(
            f"- Eres {who}; si las instrucciones adicionales de la inmobiliaria te dan un nombre o "
            "una personalidad, úsalos."
        )
    if not ctx.first_contact:
        lines.append(
            "- Ya conversaste antes con este cliente: NO te vuelvas a presentar ni saludes como si "
            "fuera la primera vez; ve directo al punto."
        )
        return "\n".join(lines)

    notice = ctx.privacy_notice_sent
    if a.greeting:
        lines.append(
            f'- PRIMER CONTACTO. Saludo de la inmobiliaria (es una GUÍA, NO un texto para copiar): "{a.greeting}"'
        )
        if not notice:
            lines.append(
                "- Preséntate como lo indica ese saludo (mismo nombre, rol, tono y frase de "
                "apertura), dicho con naturalidad."
            )
    elif not notice:
        lines.append(f"- PRIMER CONTACTO: preséntate en una frase corta y cálida como {who}.")
    intro = "" if notice else "preséntate en una sola frase y "
    lines.append(
        f"- Si el cliente ya preguntó o pidió algo, en el MISMO mensaje {intro}responde (o haz lo "
        "que pidió con las herramientas); no le preguntes otra vez lo que ya dijo. Si solo "
        "saludó, pregúntale en qué le puedes ayudar (una sola pregunta)."
    )
    if not notice:
        lines.append("- Preséntate SOLO en este primer mensaje.")
    if a.welcome.mention_catalog and a.list_url:
        lines.append(f"- Puedes mencionar que ve todo el catálogo aquí: {a.list_url}")
    if notice:
        # «preséntate» + «no digas soy el asistente virtual» se contradecían (la IA lo dudaba
        # en su razonamiento y casi siempre repetía «Soy el asistente virtual…» tras el aviso).
        # seguía igual con flash-lite porque las líneas de «preséntate»
        # seguían ahí; con el aviso ya no se piden y la guía de saludo es solo de tono.
        lines.append(
            f"- Justo antes de tu respuesta el cliente recibió el aviso de privacidad de {ctx.tenant}, "
            "que YA te presentó: NO digas «Hola» ni «soy el asistente virtual», no repitas ni "
            "resumas el aviso; a lo sumo un saludo corto según la hora (y tu nombre, si tienes) y "
            "ve directo a tu respuesta, como un empleado: «[saludo de la hora] ¿Qué estás buscando?»."
        )
    return "\n".join(lines)
