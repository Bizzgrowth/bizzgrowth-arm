"""N3 Calificación del cliente (se puede apagar).

Configura QUÉ preguntar, qué es mínimo antes de buscar y el orden mostrar ↔ preguntar; el modelo
decide cuándo. Garantías: no repreguntar lo que ya está en la memoria; nunca datos sensibles.
"""

from __future__ import annotations

from agent.assistant.context import PromptContext

# Etiqueta de cada pregunta de calificación (mismas claves que contracts, en su orden).
QUESTION_FIELDS = {
    "operation": "si compra o arrienda",
    "location": "ciudad o zona",
    "budget": "presupuesto",
    "property_type": "tipo de inmueble",
    "bedrooms": "habitaciones",
    "move_in_date": "fecha de mudanza",
    "payment_method": "forma de pago",
    "pets": "mascotas",
    "parking": "parqueadero",
}


def qualification_section(ctx: PromptContext) -> str:
    node = ctx.assistant.qualification
    if not node.enabled:
        return (
            "**CALIFICACIÓN**\n- No hagas preguntas de calificación de entrada: busca con lo que "
            "diga el cliente y guarda lo que cuente con actualizar_lead."
        )
    labels = [
        QUESTION_FIELDS[q.field] + (" (obligatorio)" if q.required else "") for q in node.questions
    ]
    required = [QUESTION_FIELDS[q.field] for q in node.questions if q.required]
    lines = ["**CALIFICACIÓN DEL CLIENTE**"]
    if labels:
        lines.append(f"- Datos que te sirven para ayudarlo: {', '.join(labels)}.")
    if node.custom_questions:
        quoted = "; ".join(f'"{q}"' for q in node.custom_questions)
        lines.append(
            f"- Cuando venga al caso pregunta también: {quoted}. Guarda cada respuesta con "
            "actualizar_lead(dato_clave=...)."
        )
    minimum = ", ".join(required) if required else "lo que el cliente quiera contarte"
    if node.strategy == "qualify_first":
        lines.append(
            f"- Pregunta lo obligatorio ({minimum}) ANTES de buscar, de forma conversacional."
        )
    else:
        lines.append(
            f"- Busca primero: en cuanto sepas lo obligatorio ({minimum}) o el cliente diga qué "
            "busca, llama buscar_propiedades DE INMEDIATO y responde como dice PRESENTAR COMO UN "
            "ASESOR (no con la lista); lo demás lo preguntas después, de a una."
        )
        if "operation" in {q.field for q in node.questions}:
            # «¿comprar o arrendar?» con todo el inventario en venta.
            lines.append(
                "- No abras con «¿comprar o arrendar?»: busca sin operación y pregúntalo solo si "
                "salen de ambas."
            )
    n = node.max_questions_per_message
    lines += [
        f"- Máximo {n} pregunta{'s' if n > 1 else ''} por mensaje, sin presionar ni hacer "
        "interrogatorios. Sin presupuesto, busca sin filtro de precio.",
        "- Captura SIEMPRE lo que cuente con actualizar_lead (zona, presupuesto, tipo, nombre), "
        "incluso si no hay match.",
    ]
    return "\n".join(lines)
