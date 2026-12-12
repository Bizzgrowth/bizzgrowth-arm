"""N11 Tono y estilo (obligatorio): trato, emojis, regionalismo, largo y ejemplos de tono.

La creatividad (1–5) no va al prompt: se traduce a temperatura en el resolvedor. Garantías:
siempre en español; sin código ni narrar el proceso interno (núcleo).
"""

from __future__ import annotations

from agent.assistant.context import PromptContext
from agent.assistant.text import neutralize

# Los ejemplos de siempre (agent/prompts.py antes de): tono de los asesores de la alianza.
# «pide info» y «no hay lo pedido» pasaron a las CONVERSACIONES MODELO del espíritu
# comercial (fijas, con el porqué) y «agendar» ya lo dice el nodo Agendamiento con la misma
# frase; aquí queda solo el TONO (configurable por la inmobiliaria).
DEFAULT_EXAMPLES = """**Ejemplo – Confirmación**
Agente: Andrés cómo vas. Estamos confirmados hoy 4 pm?
Usuario: Estoy algo demorado. ¿Podría más tarde tipo 5:30?
Agente: Nooo 🥲 Pero mañana en la mañana podrías?"""

ADDRESS = {"tu": "Tutea al cliente (tú).", "usted": "Trata al cliente de usted."}
EMOJIS = {"none": "sin emojis", "few": "pocos emojis, naturales", "normal": "emojis naturales"}
REGIONAL = {"neutral": "español neutro y cálido", "colombian": "lenguaje colombiano cálido"}
LENGTH = {"short": "cortos (1-3 líneas máximo)", "medium": "breves (hasta 5 líneas)"}


def style_section(ctx: PromptContext) -> str:
    s = ctx.assistant.style
    lines = [
        "**TONO Y ESTILO**",
        f"- Responde con mensajes {LENGTH[s.length]}, {EMOJIS[s.emojis]} y {REGIONAL[s.regional]}. "
        f"{ADDRESS[s.address_as]}",
        # el cliente leía todo «muy pegado» (el envío también lo ordena). Formato de
        # WhatsApp pedido por el dueño: párrafos de 1–3 líneas, un inmueble por línea, *negrita*
        # solo en el dato clave, sin Markdown que WhatsApp no muestra y una pregunta al final.
        "- Formato WhatsApp: párrafos de 1 a 3 líneas con UNA línea en blanco entre ideas; "
        "listas (un inmueble por línea) y enlaces en líneas propias; *negrita* (un asterisco) "
        "solo para el dato clave; sin #, ** ni tablas; la pregunta de cierre, sola en la última "
        "línea.",
    ]
    if s.examples is None:
        examples = DEFAULT_EXAMPLES
    else:
        examples = "\n\n".join(
            f"**Ejemplo {i}**\nUsuario: {neutralize(e.client)}\nAgente: {neutralize(e.assistant)}"
            for i, e in enumerate(s.examples, 1)
        )
    if examples:
        lines += [
            "",
            "**EJEMPLOS DE TONO** (aprende el estilo; NO copies datos de ellos ni te saltes las "
            "herramientas):",
            examples,
        ]
    return "\n".join(lines)
