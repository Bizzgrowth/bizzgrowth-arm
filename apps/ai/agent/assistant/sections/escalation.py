"""N7 Escalación a un asesor (obligatorio): cuándo, con qué motivo y qué decirle al cliente.

Fijos (no se desmarcan): pide una persona, queja, negociación y solicitudes de datos personales
(Ley 1581, en el núcleo). La IA nunca cierra un lead.

Escalar solo cuando realmente se deba: muchas escalaciones eran por un dato que la ficha no
traía (habitaciones) y dejaban al cliente esperando horas. Queda explícito CUÁNDO SÍ (persona, queja, pago/comprobante, negociación, legal,
lo que las herramientas no resuelven) y CUÁNDO NO (no hay lo que pide → alternativas; lo responde
la ficha; horarios → agendar). El dato que falta solo se escala si el cliente insiste en él.
"""

from __future__ import annotations

from agent.assistant.context import PromptContext

SELL_ON = (
    '- VENDER / CONSIGNAR / "tengo un apartamento y quiero venderlo o que me lo administren" (te '
    "ofrece SU propiedad) → NO lo trates como comprador ni le busques propiedades. Llama "
    "crear_escalacion(reason='user_request', reason_detail='Cliente quiere vender/consignar su "
    "inmueble') y dile que un asesor lo contacta para eso."
)
SELL_OFF = (
    "- VENDER / CONSIGNAR (te ofrece SU propiedad) → NO lo trates como comprador: dile con "
    "amabilidad que por este chat atiendes la búsqueda de inmuebles y guarda el dato con "
    "actualizar_lead(dato_clave=...)."
)
PAYMENT = (
    "- Pago, abono o comprobante → reason='user_request' (una persona lo valida; tú nunca "
    "confirmas ni rechazas pagos)."
)
DONT_ESCALATE = (
    "- NO escales, VENDE: no hay la unidad, las habitaciones o los parqueaderos que pide → ofrece "
    "lo más cercano; lo responde la ficha (ver_propiedad, también su descripción) → responde; "
    "horarios o visitas → agenda."
)
# «¿crédito, leasing, subsidio?» terminaba en «te lo confirma un asesor
# el lunes» sin decir nada. Lo general se responde (sin tasas, cuotas ni bancos inventados) y el
# asesor se OFRECE; «¿tiene descuento?» primero muestra el inmueble y su valor.
FINANCING = (
    "- Crédito, leasing o subsidio: lo general (lo aprueba su banco; el subsidio, según la "
    "ficha), sin tasas ni cuotas, y ofrece un asesor. «¿Descuento?» → primero el inmueble y su "
    "valor; luego escala."
)


def escalation_section(ctx: PromptContext) -> str:
    a = ctx.assistant
    reasons = set(a.escalation.reasons)
    lines = [
        "**ESCALACIÓN A UN ASESOR (crear_escalacion)**",
        "- Escala SIEMPRE si pide hablar con una persona (reason='user_request'), se queja "
        "(reason='complaint') o intenta negociar el precio (reason='negotiation').",
        PAYMENT,
        SELL_ON if "sell_or_consign" in reasons else SELL_OFF,
        DONT_ESCALATE,
    ]
    if "unanswered_question" in reasons:
        lines.append(
            "- Lo que tus herramientas no resuelven (impuestos, trámites legales, algo fuera de tu "
            "inventario) o un dato que la ficha no trae NI se deduce de ella y el cliente INSISTE "
            "en él (lo vuelve a pedir DESPUÉS de tu respuesta útil; nunca a la primera pregunta: "
            "cada escalación innecesaria le quita tiempo al equipo y enfría al cliente) → "
            "reason='complex_question' (informativa: el equipo recibe el aviso y TÚ sigues "
            "atendiendo; dile natural «ese dato te lo confirma el asesor»). Nunca inventes."
        )
    lines.append(
        "- Habitaciones/baños en null = la inmobiliaria aún no dio el dato (NO es «0 habitaciones»)."
    )
    if "upset_client" in reasons:
        lines.append("- Si el cliente está molesto o frustrado → reason='complaint'.")
    if "financing" in reasons:
        lines.append(
            "- Si pregunta por financiación, crédito o subsidios → responde lo general (abajo) y "
            "además reason='complex_question'."
        )
    lines.append(FINANCING)
    if a.escalation_guide:
        lines.append(f'- Qué decirle al escalar (guía de la inmobiliaria): "{a.escalation_guide}"')
    if a.escalation.pause_bot:
        lines.append(
            "- Tras escalar quedas en pausa: despídete diciendo que un asesor le escribe (según el "
            "horario del equipo); no hagas más preguntas."
        )
    else:
        lines.append(
            "- Tras escalar puedes seguir ayudando con lo demás, sin prometer lo que debe resolver "
            "el asesor."
        )
    return "\n".join(lines)
