"""Motor del agente: bucle manual de tools sobre google-genai, SIN estado entre peticiones.

Entrada: todo el contexto llega en `AgentRunIn` (historial, citas, lo mostrado, RAG, y desde la
configuración por nodos `assistant_config`). La sesión de Gemini se reconstruye en cada turno a
partir del historial recibido, por lo que el servicio escala horizontalmente. Los nodos
configuran objetivos, conocimiento, herramientas y límites; el modelo decide (no hay árbol de
estados). Plazos de 20 s por llamada, 40 s por turno (`guard.TurnClock`).
"""

from __future__ import annotations

import logging

from agent.assistant import resolve_payload
from agent.assistant.phone_request import asked_for_phone
from agent.assistant.sections.menus import menus_section
from agent.assistant.sections.spam import spam_hint_text
from agent.engine.answer_checks import (
    claims_escalation,
    hollow_reply,
    invented_places,
    shown_for,
    wants_human,
)
from agent.engine.context import (
    HISTORY_CHAR_LIMIT,
    PREFERENCE_KEYS,
    UNAVAILABLE_SHOWN_HEADER,
    USER_ROLES,
    _build_state,
    _shown_context_text,
    build_contents,
    compose_inbound,
    contents_from_turns,
    initial_profile,
    select_window,
)
from agent.engine.guard import TurnClock, TurnDeadlineExceeded
from agent.engine.loop import (
    LLM,
    GeminiLLM,
    GeminiUnavailable,
    GenerationSettings,
    Usage,
    _generate,
    is_gemini_api_error,
    llm_limits,
    run_tool_loop,
)
from agent.engine.meta_notes import drop_repeat_greeting, question_last, strip_meta
from agent.engine.output import empty_output, finalize
from agent.engine.plan import plan_text
from agent.engine.retries import (
    ACTIVE_STATUSES,
    APPOINTMENT_KEYWORDS,
    NEGOTIATION_RE,
    RETRY_APPOINTMENT,
    RETRY_APPOINTMENT_TOOLS,
    RETRY_CODE,
    RETRY_ESCALATION,
    RETRY_HOLLOW,
    RETRY_INVENTORY,
    RETRY_NEGOTIATION,
    RETRY_SEARCH,
    RETRY_SEARCH_TOOLS,
    RETRY_SHOW_FIRST,
    SEARCH_KEYWORDS,
    asks_private_data,
    forced,
    has_any,
    wants_appointment,
)
from agent.engine.review import (
    drop_listed_slots,
    review_notes,
    shows_nothing,
    tidy_closing,
    whatsapp_bold,
)
from agent.engine.rewrite import revise
from agent.engine.trace import trace_note
from agent.filters import sanitize_response
from agent.injection import SECURITY_HINT, detect_injection
from agent.memory import render_memory_section
from agent.prompts import build_system_instruction
from agent.providers.chain import llm_report
from agent.providers.errors import scrub
from agent.replies import presents_properties
from app.config import Settings
from app.constants import HISTORY_MESSAGE_MAX_CHARS, MAX_TOOL_ROUNDS, MEMORY_SUMMARY_MAX_CHARS
from app.schemas import AgentRunIn, AgentRunOut
from tools.gateway import GatewayClient
from tools.menu_declaration import MENU_TOOL
from tools.runtime import ToolRuntime
from tools.runtime.menus import quick_replies_out

__all__ = [
    "ACTIVE_STATUSES",
    "APPOINTMENT_KEYWORDS",
    "FALLBACK_DOWN",
    "FALLBACK_EMPTY",
    "HISTORY_CHAR_LIMIT",
    "LLM",
    "NEGOTIATION_RE",
    "PREFERENCE_KEYS",
    "SEARCH_KEYWORDS",
    "UNAVAILABLE_SHOWN_HEADER",
    "USER_ROLES",
    "GeminiLLM",
    "GeminiUnavailable",
    "GenerationSettings",
    "TurnDeadlineExceeded",
    "Usage",
    "build_contents",
    "compose_inbound",
    "contents_from_turns",
    "empty_output",
    "finalize",
    "first_contact",
    "initial_profile",
    "is_gemini_api_error",
    "run_agent",
    "run_tool_loop",
    "select_window",
]

logger = logging.getLogger(__name__)

# Último recurso (todos los proveedores fallaron o se venció el plazo). No suena a error: la API
# crea la escalación con `fallback=True`, así que es cierto que un asesor lo recibe. Sin «en
# breve»: fuera de horario sería una promesa falsa (misma regla que el nodo Horario, hours.py).
FALLBACK_DOWN = (
    "¡Gracias por escribirnos! 🙌 Ya le paso tu mensaje a un asesor para que te responda "
    "lo antes posible."
)
FALLBACK_EMPTY = "Cuéntame un poco más sobre lo que buscas para ayudarte mejor 🏡"

_DEFAULT = object()


def first_contact(payload: AgentRunIn) -> bool:
    """Primer contacto: lo dice la API o, si no, no hay respuestas previas ni memoria."""
    conv = payload.conversation
    if conv.first_contact is not None:
        return conv.first_contact
    answered = any(
        m.role.lower() not in USER_ROLES and m.role.lower() != "system" and m.content.strip()
        for m in conv.messages
    )
    mem = payload.memory
    return not answered and not (mem.summary or "").strip() and mem.messages_not_in_window == 0


async def run_agent(
    payload: AgentRunIn,
    *,
    settings: Settings,
    llm: LLM,
    gateway: GatewayClient,
    max_tool_rounds: int = MAX_TOOL_ROUNDS,
    turn_deadline_seconds: float | None | object = _DEFAULT,
    call_timeout_seconds: float | None | object = _DEFAULT,
) -> AgentRunOut:
    """Un turno. Los plazos salen del proveedor (`GeminiLLM`: 40 s / 20 s; puente: sin plazo);
    las pruebas los cambian por parámetro."""
    model = getattr(llm, "primary_model", None) or settings.model_agent
    assistant = resolve_payload(payload)
    if payload.conversation.bot_paused:
        return empty_output(payload, model, "bot_paused", assistant)

    deadline, per_call = llm_limits(llm)
    if turn_deadline_seconds is not _DEFAULT:
        deadline = turn_deadline_seconds  # type: ignore[assignment]
    if call_timeout_seconds is not _DEFAULT:
        per_call = call_timeout_seconds  # type: ignore[assignment]
    clock = TurnClock(deadline, per_call)  # type: ignore[arg-type]

    state = _build_state(payload)
    # menús de opciones de la inmobiliaria (herramienta y sección solo si están encendidos).
    state.menus = payload.menus
    menus_on = bool(payload.menus and payload.menus.enabled)
    runtime = ToolRuntime.for_assistant(gateway, state, assistant)
    lead = payload.lead
    contact = (
        # Solo el nombre que dio el cliente (la API ya no envía el del perfil de WhatsApp).
        lead.name if lead and lead.name else None
    )
    user_text = compose_inbound(payload.inbound.text, payload.inbound.media_descriptions)
    turns, dropped = select_window(
        payload.conversation.messages,
        user_text,
        assistant.history_max_messages,
        token_budget=assistant.history_token_budget,
        message_max_chars=HISTORY_MESSAGE_MAX_CHARS,
    )
    # si el mensaje (o lo extraído de un adjunto) intenta dar órdenes o sacar información
    # reservada, el modelo recibe el aviso en ESTE turno (el prompt fijo no crece).
    signal = detect_injection(user_text)
    memory_text = render_memory_section(
        profile=state.profile,
        summary=payload.memory.summary,
        omitted_messages=payload.memory.messages_not_in_window + dropped,
        summary_max_chars=MEMORY_SUMMARY_MAX_CHARS,
    )
    system = build_system_instruction(
        assistant=assistant,
        contact_name=contact,
        appointments=[a.model_dump() for a in payload.appointments],
        bot_prompt=None,
        rag_context=payload.rag_context,
        now=payload.now,
        conversation_summary=memory_text,
        channel=payload.channel.type,
        has_phone=payload.channel.has_phone and bool(state.phone),
        phone_asked=asked_for_phone(payload.conversation.messages),
        first_contact=first_contact(payload),
        privacy_notice_sent=payload.conversation.privacy_notice_sent,
        # la regla de lo editado/borrado solo si el historial trae esas marcas.
        extra_context="\n\n".join(
            x
            for x in (
                _shown_context_text(state),
                trace_note(m.content for m in payload.conversation.messages),
                # señales de spam que vio la API en lo pendiente (dudoso).
                spam_hint_text(payload.context.spam_check)
                if assistant.has_tool("marcar_spam")
                else "",
                # el plan del turno (todo lo que pidió, «ok», molesto, retomar).
                plan_text(payload.inbound.text or "", state, bool(signal)),
            )
            if x
        ),
    )

    if menus_on:
        system = f"{system}\n\n{menus_section(payload.menus)}"

    if signal:
        logger.info(
            "[agent] intento de manipulación tenant=%s tipos=%s origen=%s",
            payload.tenant.id,
            ",".join(signal.kinds),
            ",".join(signal.sources),
        )
    contents = contents_from_turns(turns, f"{user_text}\n{SECURITY_HINT}" if signal else user_text)
    usage = Usage()
    gen = GenerationSettings(
        temperature=assistant.temperature,
        allowed_tools=[*assistant.tools, MENU_TOOL] if menus_on else assistant.tools,
        pause_bot=assistant.escalation.pause_bot,
    )

    transcript: list = []  # la conversación del último intento (para la revisión)

    async def attempt(extra: str = "", force: list[str] | None = None) -> str:
        return await run_tool_loop(
            llm=llm,
            model=model,
            system=system + extra,
            contents=contents,
            runtime=runtime,
            max_rounds=max_tool_rounds,
            usage=usage,
            force=force,
            gen=gen,
            clock=clock,
            transcript=transcript,
        )

    text = ""
    down = False
    did_retry = False
    try:
        text = await attempt()
    except TurnDeadlineExceeded:
        logger.warning("plazo del turno vencido tenant=%s", payload.tenant.id)
    except GeminiUnavailable as exc:
        down = True
        logger.error("modelo no disponible: %s", scrub(str(exc)))
    except Exception:
        logger.exception("Error en el bucle del agente")

    incoming = payload.inbound.text
    used = set(state.tools_used())
    tools = assistant.tools

    async def retry(extra: str, force: list[str] | None) -> None:
        nonlocal text, did_retry, down
        did_retry = True
        try:
            new = await attempt(extra, force)
            if new and new.strip():
                text = new
        except TurnDeadlineExceeded:
            logger.warning("plazo del turno vencido en el reintento tenant=%s", payload.tenant.id)
        except GeminiUnavailable:
            down = True
        except Exception:
            logger.exception("Fallo el reintento forzado")

    def can_retry() -> bool:
        # si el asistente pausó la conversación (pausar_conversacion) no se reintenta nada:
        # `finalize` devuelve la salida vacía (`skipped_reason="bot_paused"`). tampoco si
        # decidió que el turno no necesita respuesta (`sin_respuesta`, `skipped_reason="no_reply"`).
        if state.agent_paused or state.no_reply:
            return False
        return not down and not did_retry and not clock.hit and not clock.expired()

    # Pedido de datos ajenos/internos: ni búsqueda ni cita forzadas (la negociación sí escala).
    private = asks_private_data(incoming)
    if can_retry() and NEGOTIATION_RE.search(incoming) and "crear_escalacion" not in used:
        await retry(RETRY_NEGOTIATION, forced(tools, ["crear_escalacion"]))
    # pidió una persona o reclamó, o el texto dice «ya escalé», sin la herramienta.
    if (
        can_retry()
        and "crear_escalacion" in tools
        and "crear_escalacion" not in used
        and (wants_human(incoming) or claims_escalation(text, used))
    ):
        await retry(RETRY_ESCALATION, forced(tools, ["crear_escalacion"]))
    if (
        can_retry()
        and not private
        and assistant.scheduling_on
        and wants_appointment(incoming)
        and not any(a.get("status") in ACTIVE_STATUSES for a in state.appointments)
        and not used.intersection(
            {
                "consultar_disponibilidad",
                "solicitar_cita",
                "cancelar_cita",
                "reprogramar_cita",
                "confirmar_asistencia",
            }
        )
        and state.total_calls() == 0
    ):
        await retry(RETRY_APPOINTMENT, forced(tools, RETRY_APPOINTMENT_TOOLS))
    if (
        can_retry()
        and not private
        and text
        and has_any(incoming, SEARCH_KEYWORDS)
        and state.total_calls() == 0
        and not presents_properties(text)  # ficha 🏠 o lista numerada
    ):
        await retry(RETRY_SEARCH, forced(tools, RETRY_SEARCH_TOOLS))
    # inventario que ninguna herramienta trajo o respuesta vacía tras el menú.
    if can_retry() and text and not private:
        places = invented_places(text, state)
        quick = quick_replies_out(state, shown_for(text, state, runtime.list_max))
        hollow = None if places else hollow_reply(text, state, quick, incoming)
        if places:
            search = forced(tools, ["buscar_propiedades"]) if state.search_calls == 0 else None
            await retry(RETRY_INVENTORY.replace("{places}", ", ".join(places)), search)
        elif hollow:
            await retry(RETRY_HOLLOW.replace("{why}", hollow), None)
    # pedía que le mostraran algo y el borrador no trae ni un dato.
    if can_retry() and text and not private and shows_nothing(incoming, text, state):
        await retry(RETRY_SHOW_FIRST, forced(tools, ["buscar_propiedades"]))
    # revisión del borrador como asesor (¿respondí todo? ¿disculpa? ¿corto tras «ok»?).
    # Va aunque ya hubo un reintento (: el reintento de cita dejó sin revisar
    # «¿tiene parqueadero?»): es una sola llamada SIN herramientas y como mucho una por turno.
    reviewable = not (state.agent_paused or state.no_reply or down or clock.hit or clock.expired())
    notes = (
        review_notes(incoming, text, state, did_retry)
        if reviewable and text and not private
        else []
    )
    if notes:
        did_retry = True
        draft = text
        try:
            text = await revise(
                lambda c, extra: _generate(
                    llm,
                    model=model,
                    system=system + extra,
                    contents=c,
                    gen=gen,
                    clock=clock,
                    usage=usage,
                    no_tools=True,
                ),
                transcript,
                text,
                notes,
            )
        except (TurnDeadlineExceeded, GeminiUnavailable):
            clock.hit = False  # el borrador ya está completo: sale ese
            logger.warning("revisión del borrador sin respuesta tenant=%s", payload.tenant.id)
        except Exception:
            logger.exception("Falló la revisión del borrador")
        # traza para el cuaderno de lecciones (qué se corrigió y si la reescritura salió).
        logger.info(
            "revisión del borrador notas=%s reescrita=%s",
            [n[:48] for n in notes],
            text != draft,
        )
    if text:
        # sin notas internas y la pregunta al final, antes de ordenar el cierre.
        text = tidy_closing(question_last(strip_meta(whatsapp_bold(sanitize_response(text)))))
        text = drop_repeat_greeting(text, payload.conversation.messages, payload.now)
        menu = quick_replies_out(state, shown_for(text, state, runtime.list_max))
        text = drop_listed_slots(text, menu)

    if not (text and text.strip()) and can_retry():
        await retry(RETRY_CODE, None)
        if text:
            text = sanitize_response(text)

    fallback = False
    if clock.hit:
        # Plazo vencido: contingencia aunque hubiera texto parcial (no se ejecutó nada más).
        fallback, text = True, FALLBACK_DOWN
    elif not (text and text.strip()):
        fallback = down
        text = FALLBACK_DOWN if down else FALLBACK_EMPTY

    duration = clock.elapsed_ms()
    provider, model, attempts = llm_report(llm, model)
    logger.info(
        "agent run tenant=%s version=%s tools=%d media=%d ms=%d deadline=%s provider=%s",
        payload.tenant.id,
        assistant.version.number if assistant.version else "-",
        state.total_calls(),
        len(state.media_queue),
        duration,
        clock.hit,
        provider or "-",
    )
    return finalize(
        payload,
        state,
        runtime,
        text,
        usage,
        model,
        fallback=fallback,
        assistant=assistant,
        duration_ms=duration,
        deadline_hit=clock.hit,
        provider=provider,
        attempts=attempts,
    )
