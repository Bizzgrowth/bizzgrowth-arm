"""Agente simulado (AI_FAKE_MODE=true): respuestas deterministas sin llamar a Gemini.

Pensado para E2E y desarrollo sin claves. Si la pasarela está configurada, las acciones de
escalación y búsqueda se ejecutan de verdad contra la API; si no, se simulan sin red.
"""

from __future__ import annotations

from agent.assistant import resolve_payload
from agent.engine import SEARCH_KEYWORDS, Usage, empty_output, finalize, initial_profile
from app.config import Settings
from app.schemas import AgentRunIn, AgentRunOut
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.state import RunState

ESCALATE_WORDS = [
    "humano",
    "asesor",
    "persona",
    "queja",
    "descuento",
    "negociar",
    "vender",
    "consignar",
]


def _has(text: str, words: list[str]) -> bool:
    return any(w in text for w in words)


def location_line(p: dict) -> str:
    """Dirección solo si la API la envía (exacta o visita confirmada); si no, zona/ciudad."""
    where = ", ".join(x for x in (p.get("zone"), p.get("city")) if x)
    if p.get("address"):
        return ", ".join(x for x in (p["address"], p.get("zone")) if x)
    return f"{where} (ubicación aproximada)" if where else "Ubicación aproximada"


def _fmt_price(p: dict) -> str:
    value = p.get("price") or p.get("rent_price") or 0
    return f"${value:,.0f}".replace(",", ".")


async def run_fake_agent(
    payload: AgentRunIn, *, settings: Settings, gateway: GatewayClient | None
) -> AgentRunOut:
    model = "fake"
    assistant = resolve_payload(payload)
    if payload.conversation.bot_paused:
        return empty_output(payload, model, "bot_paused", assistant)

    lead = payload.lead
    state = RunState(
        profile=initial_profile(payload),
        tenant_id=payload.tenant.id,
        phone=(lead.phone if lead and lead.phone else None) or payload.inbound.phone,
        lead_id=lead.id if lead else None,
        lead_name=lead.name if lead else None,
        conversation_id=payload.conversation.id,
        appointments=[a.model_dump() for a in payload.appointments],
        shown_property_ids=list(payload.context.shown_property_ids),
        shown_properties=list(payload.context.shown_properties),
        media_sent=set(payload.context.media_sent),
    )
    runtime = ToolRuntime.for_assistant(
        gateway,  # type: ignore[arg-type]  # None solo cuando no hay pasarela (rama simulada)
        state,
        assistant,
    )
    text_in = payload.inbound.text.lower()
    name = (lead.name if lead and lead.name else None) or payload.inbound.sender_name or "Cliente"
    tenant_name = assistant.tenant_name or "la inmobiliaria"
    who = f"{assistant.assistant_name}, el" if assistant.assistant_name else "el"

    if _has(text_in, ESCALATE_WORDS):
        if gateway is not None:
            await runtime.execute(
                "crear_escalacion",
                {"reason": "user_request", "reason_detail": "Escalación simulada (AI_FAKE_MODE)"},
            )
        else:
            state.escalated = True
            state.record_action("escalation_created")
        reply = "Claro, te paso con un asesor que te contactará en breve 😊 (modo simulado)"
    elif _has(text_in, SEARCH_KEYWORDS) and gateway is not None:
        result = await runtime.execute("buscar_propiedades", {})
        props = (result.get("data") or {}).get("properties", []) if result.get("success") else []
        if props:
            # el listado es UNA lista numerada en un solo mensaje (sin fotos).
            lines = [
                f"{n}. *{p['title']}* — {_fmt_price(p)} {p.get('currency', 'COP')} · "
                f"{location_line(p)}"
                for n, p in enumerate(props, 1)
            ]
            reply = (
                "Estas son algunas opciones que te pueden gustar (modo simulado):\n"
                + "\n".join(lines)
                + "\n¿Cuál te llama la atención? Dime el número 😊"
            )
        else:
            reply = "Justo ahora no tengo algo así disponible; te aviso apenas entre algo 😊"
    else:
        reply = (
            f"¡Hola {name}! Soy {who} asistente virtual de {tenant_name} (modo simulado). "
            "¿Qué tipo de propiedad buscas?"
        )

    return finalize(payload, state, runtime, reply, Usage(), model, assistant=assistant)
