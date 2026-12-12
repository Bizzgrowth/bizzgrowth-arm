"""Salida del turno: límites de la respuesta, álbum automático, `context_update`, uso y avisos."""

from __future__ import annotations

from agent.assistant import Assistant
from agent.engine.context import compose_inbound
from agent.engine.loop import Usage
from agent.engine.menu_repeat import recently_offered
from agent.filters import out_of_role_reply
from agent.injection import detect_injection
from agent.leak_guard import guard_leak
from agent.replies import PROP_MARKER, limit_property_sections, mentioned_in_order
from app.menus_schemas import QuickRepliesOut
from app.schemas import (
    AgentRunIn,
    AgentRunOut,
    AssistantVersionOut,
    AttemptOut,
    ContextUpdateOut,
    MediaOut,
    MemoryUpdateOut,
    SecurityOut,
    ShownListOut,
    UsageOut,
)
from tools.runtime import ToolRuntime, property_summary, trim_ids
from tools.runtime.menus import quick_replies_out
from tools.state import MAX_SHOWN_SUMMARIES, RunState


def _version(assistant: Assistant | None) -> AssistantVersionOut | None:
    v = assistant.version if assistant else None
    return AssistantVersionOut(id=v.id, number=v.number, mode=v.mode) if v else None


def _warnings(payload: AgentRunIn, assistant: Assistant | None) -> list[str]:
    return list(assistant.warnings) if assistant else list(payload.input_warnings)


def empty_output(
    payload: AgentRunIn, model: str, reason: str, assistant: Assistant | None = None
) -> AgentRunOut:
    ctx = payload.context
    return AgentRunOut(
        reply_text="",
        context_update=ContextUpdateOut(
            shown_property_ids=ctx.shown_property_ids,
            shown_properties=ctx.shown_properties,
            media_sent=ctx.media_sent,
            shown_list=_previous_list(payload),
        ),
        usage=UsageOut(model=model),
        skipped_reason=reason,
        warnings=_warnings(payload, assistant),
        assistant_version=_version(assistant),
    )


def _usage(
    usage: Usage,
    state: RunState,
    model: str,
    duration_ms: int,
    deadline_hit: bool,
    provider: str = "",
    attempts: list[dict] | None = None,
) -> UsageOut:
    return UsageOut(
        tokens_in=usage.tokens_in,
        tokens_out=usage.tokens_out,
        tokens_thought=usage.tokens_thought,
        tokens_cached=usage.tokens_cached,
        model=model,
        rounds=usage.rounds,
        tool_calls=state.total_calls(),
        duration_ms=duration_ms,
        deadline_hit=deadline_hit,
        provider=provider,
        attempts=[AttemptOut(**a) for a in attempts or []],
    )


def _silent_output(
    payload: AgentRunIn,
    state: RunState,
    usage: Usage,
    model: str,
    assistant: Assistant | None,
    duration_ms: int,
    deadline_hit: bool,
    provider: str = "",
    attempts: list[dict] | None = None,
) -> AgentRunOut:
    """El asistente decidió no contestar: no sale NADA hacia el cliente (ni texto, ni álbum, ni
    contingencia).
    -  `pausar_conversacion`: la API ya pausó la conversación y dejó la nota interna;
      `skipped_reason="bot_paused"`.
    -  `sin_respuesta`: el turno no necesita respuesta; sin pausa ni escalación;
      `skipped_reason="no_reply"` con el motivo en `no_reply_reason` (traza y monitor)."""
    ctx = payload.context
    no_reply = state.no_reply if not state.agent_paused else None
    return AgentRunOut(
        reply_text="",
        actions_performed=state.actions,
        escalated=state.escalated,
        context_update=ContextUpdateOut(
            shown_property_ids=ctx.shown_property_ids,
            shown_properties=ctx.shown_properties,
            media_sent=ctx.media_sent,
            shown_list=_previous_list(payload),
        ),
        memory_update=MemoryUpdateOut(profile=state.profile),
        usage=_usage(usage, state, model, duration_ms, deadline_hit, provider, attempts),
        tool_trace=[t.as_dict() for t in state.trace],
        reasoning=usage.reasoning(),
        fallback=False,
        skipped_reason="no_reply" if no_reply else "bot_paused",
        no_reply_reason=no_reply["reason"] if no_reply else None,
        warnings=_warnings(payload, assistant),
        assistant_version=_version(assistant),
        security=_security(payload, None),
    )


def _previous_list(payload: AgentRunIn) -> ShownListOut | None:
    prev = payload.context.shown_list
    return ShownListOut(**prev.model_dump()) if prev and prev.ids else None


def _shown_list(state: RunState, shown: list[str]) -> ShownListOut | None:
    """La lista numerada vigente: la de este turno si presentó 2+ inmuebles de una búsqueda de
    ESTE turno; si no, la anterior sin cambios (la API la guarda y la devuelve)."""
    meta = state.last_search_meta
    searched = set(meta.get("ids") or [])
    listed = [pid for pid in shown if pid in searched]
    if len(listed) >= 2:
        return ShownListOut(
            ids=listed,
            at=state.now,
            total=meta.get("total"),
            catalog_url=meta.get("catalog_url"),
        )
    prev = state.shown_list
    return ShownListOut(**prev) if prev and prev.get("ids") else None


def _security(payload: AgentRunIn, leak: str | None) -> SecurityOut | None:
    """Intento de manipulación del turno (tipos y origen, nunca el texto) y si el filtro de
    salida tuvo que reemplazar la respuesta."""
    signal = detect_injection(
        compose_inbound(payload.inbound.text, payload.inbound.media_descriptions)
    )
    if not signal and not leak:
        return None
    return SecurityOut(
        injection_attempt=bool(signal),
        kinds=signal.kinds,
        sources=signal.sources,
        output_blocked=leak,
    )


def _out_of_role_guard(text: str, state: RunState, assistant: Assistant | None) -> str:
    """Si el filtro de salida reemplazó una respuesta fuera de rol (código, SQL, etiquetas,
    comandos, JSON), se personaliza con el nombre de la inmobiliaria y queda registrado."""
    if text != out_of_role_reply(None):
        return text
    state.record_action("out_of_role_blocked")
    return out_of_role_reply(assistant.tenant_name if assistant else None)


def finalize(
    payload: AgentRunIn,
    state: RunState,
    runtime: ToolRuntime,
    text: str,
    usage: Usage,
    model: str,
    *,
    fallback: bool = False,
    assistant: Assistant | None = None,
    duration_ms: int = 0,
    deadline_hit: bool = False,
    provider: str = "",
    attempts: list[dict] | None = None,
) -> AgentRunOut:
    """Aplica límites a la respuesta, arma el álbum automático y el `context_update`."""
    if state.agent_paused or state.no_reply:
        return _silent_output(
            payload, state, usage, model, assistant, duration_ms, deadline_hit, provider, attempts
        )
    text = _out_of_role_guard(text, state, assistant)
    # la respuesta nunca revela el prompt ni las herramientas (se reemplaza completa).
    text, leak = guard_leak(text, assistant.tenant_name if assistant else payload.tenant.name)
    if leak:
        state.record_action("prompt_leak_blocked")
    max_props = runtime.max_properties
    text = limit_property_sections(text, max_props)

    # lo presentado, en el orden del texto (la lista numerada), hasta `list_max`.
    shown = mentioned_in_order(text, state.properties_seen)[: runtime.list_max]
    auto = assistant is not None and assistant.search.auto_album
    if (
        len(shown) == 1
        and (auto or shown[0] in state.detailed_ids or PROP_MARKER in text)
        and not any(m.property_id == shown[0] for m in state.media_queue)
    ):
        # UNA propiedad (la ficha que pidió, con 🏠): el primer tramo de lo que la inmobiliaria
        # eligió, con los topes, salvo que ya pidiera un medio de ella (p. ej. el video). un
        # listado de varias NUNCA lleva fotos, ni con `auto_album` (la API también lo impone).
        runtime.auto_queue_album(shown[0])

    ids = trim_ids(state.shown_property_ids + shown)
    summaries = {p.get("id"): p for p in state.shown_properties}
    for pid in shown:
        summaries[pid] = property_summary(state.properties_seen[pid])
    shown_props = [summaries[i] for i in ids if i in summaries][-MAX_SHOWN_SUMMARIES:]

    # la API registra lo que de verdad salió (una clave por archivo); aquí solo se conserva.
    media_sent = set(state.media_sent)
    media_out = [MediaOut(**item.as_dict()) for item in state.media_queue]

    # Memoria: lo presentado en esta respuesta y lo que ya no está disponible.
    viewed = [property_summary(state.properties_seen[pid]) for pid in shown]
    if viewed:
        state.learn({"viewed_properties": viewed})
    gone = [p for p in state.shown_properties if state.is_unavailable(str(p.get("id", "")))]
    if gone:
        state.learn(
            {"unavailable_properties": [{"id": p.get("id"), "title": p.get("title")} for p in gone]}
        )

    reason = None
    if fallback:
        reason = "deadline_exceeded" if deadline_hit else "model_unavailable"
    return AgentRunOut(
        reply_text=text,
        media=media_out,
        actions_performed=state.actions,
        escalated=state.escalated,
        context_update=ContextUpdateOut(
            shown_property_ids=ids,
            shown_properties=shown_props,
            media_sent=sorted(media_sent),
            shown_list=_shown_list(state, shown),
        ),
        memory_update=MemoryUpdateOut(profile=state.profile),
        usage=_usage(usage, state, model, duration_ms, deadline_hit, provider, attempts),
        tool_trace=[t.as_dict() for t in state.trace],
        reasoning=usage.reasoning(),
        fallback=fallback,
        skipped_reason=reason,
        warnings=_warnings(payload, assistant),
        assistant_version=_version(assistant),
        security=_security(payload, leak),
        # sin menú si la respuesta es la contingencia o el filtro la reemplazó.
        quick_replies=None if (fallback or leak) else _menu(payload, state, shown),
    )


def _menu(payload: AgentRunIn, state: RunState, shown: list[str]) -> QuickRepliesOut | None:
    """El menú del turno, salvo un menú fijo que ya salió hace poco."""
    quick = quick_replies_out(state, shown)
    if recently_offered(payload.conversation.messages, payload.menus, quick):
        return None
    return quick
