"""Cliente LLM (Gemini), consumo de tokens y bucle manual de tools del agente."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field
from typing import Any, Protocol

from google import genai
from google.genai import types

from agent.confidential import redact_for_model
from agent.engine.guard import (
    TOOL_NOT_ENABLED,
    TurnClock,
    TurnDeadlineExceeded,
    model_view,
)
from agent.engine.said import join_said
from app.constants import (
    AGENT_CALL_TIMEOUT_SECONDS,
    AGENT_MAX_OUTPUT_TOKENS,
    AGENT_THINKING_LEVEL,
    AGENT_TURN_DEADLINE_SECONDS,
)
from tools.declarations import build_tool
from tools.runtime import ToolRuntime
from tools.runtime.employee import NO_REPLY_AFTER_ACTION, no_reply_conflicts


class GeminiUnavailable(Exception):
    """Gemini no responde: error que no se arregla reintentando (401/403/429/5xx) o plazo."""


def is_gemini_api_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(code, int) and (code in (401, 403, 429) or code >= 500):
        return True
    if type(exc).__name__ in {
        "ClientError",
        "ServerError",
        "APIError",
        "PermissionDenied",
        "ResourceExhausted",
    }:
        return True
    msg = str(exc).upper()
    return any(k in msg for k in ("PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "QUOTA", "API KEY"))


def _is_thinking_rejected(exc: Exception) -> bool:
    """400 porque el modelo no acepta el nivel de razonamiento: se reintenta sin él."""
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    return code == 400 and "think" in str(exc).lower()


# ----------------------------------------------------------------------------- LLM


class LLM(Protocol):
    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> Any: ...


class GeminiLLM:
    """Un cliente de google-genai por proceso (lo reutiliza `app.deps`). Con plazos de."""

    provider = "gemini"
    call_timeout_seconds: float | None = AGENT_CALL_TIMEOUT_SECONDS
    turn_deadline_seconds: float | None = AGENT_TURN_DEADLINE_SECONDS

    def __init__(self, api_key: str) -> None:
        self._client = genai.Client(api_key=api_key)

    def __repr__(self) -> str:  # nunca la clave
        return "GeminiLLM()"

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> Any:
        return await self._client.aio.models.generate_content(
            model=model, contents=contents, config=config
        )


def llm_limits(llm: Any) -> tuple[float | None, float | None]:
    """(plazo del turno, plazo por llamada) del proveedor; por defecto los de."""
    return (
        getattr(llm, "turn_deadline_seconds", AGENT_TURN_DEADLINE_SECONDS),
        getattr(llm, "call_timeout_seconds", AGENT_CALL_TIMEOUT_SECONDS),
    )


def token_counts(resp: Any) -> tuple[int, int, int, int]:
    """(entrada, salida facturable = respuesta + razonamiento, razonamiento, entrada en caché)."""
    meta = getattr(resp, "usage_metadata", None)
    if not meta:
        return 0, 0, 0, 0
    out = getattr(meta, "response_token_count", None)
    if out is None:
        out = getattr(meta, "candidates_token_count", 0) or 0
    thought = getattr(meta, "thoughts_token_count", 0) or 0
    return (
        getattr(meta, "prompt_token_count", 0) or 0,
        out + thought,
        thought,
        getattr(meta, "cached_content_token_count", 0) or 0,
    )


REASONING_MAX = 4000


def _thought_of(resp: Any) -> str:
    """Partes `thought` con texto de la respuesta (razonamiento), unidas."""
    cands = getattr(resp, "candidates", None) or []
    if not cands or not getattr(cands[0], "content", None):
        return ""
    return "".join(
        p.text
        for p in (cands[0].content.parts or [])
        if getattr(p, "thought", False) and getattr(p, "text", None)
    ).strip()


@dataclass
class Usage:
    tokens_in: int = 0
    tokens_out: int = 0  # respuesta + razonamiento (salida facturable, como antes)
    tokens_thought: int = 0
    tokens_cached: int = 0
    rounds: int = 0
    # texto de razonamiento que entregó el proveedor (DeepSeek `reasoning_content`,
    # Anthropic `thinking`), para la traza interna de la Bandeja. Acotado: nunca un muro de texto.
    thoughts: list[str] = field(default_factory=list)

    def add(self, resp: Any) -> None:
        self.rounds += 1
        t_in, t_out, thought, cached = token_counts(resp)
        self.tokens_in += t_in
        self.tokens_out += t_out
        self.tokens_thought += thought
        self.tokens_cached += cached
        text = _thought_of(resp)
        if text and sum(len(t) for t in self.thoughts) < REASONING_MAX:
            self.thoughts.append(text)

    def reasoning(self) -> str | None:
        """Razonamiento del turno recortado a `REASONING_MAX` caracteres (o None)."""
        text = "\n\n".join(self.thoughts).strip()
        if not text:
            return None
        return text if len(text) <= REASONING_MAX else text[: REASONING_MAX - 1].rstrip() + "…"


@dataclass
class GenerationSettings:
    """Parámetros del modelo para el turno (temperatura del nodo Tono; resto fijo)."""

    temperature: float
    max_output_tokens: int = AGENT_MAX_OUTPUT_TOKENS
    thinking: bool = True
    allowed_tools: list[str] | None = None  # None = todas las declaradas
    pause_bot: bool = True
    _tool: types.Tool | None = field(default=None, repr=False)

    def tool(self) -> types.Tool:
        if self._tool is None:
            self._tool = build_tool(self.allowed_tools)
        return self._tool

    def allows(self, name: str) -> bool:
        return self.allowed_tools is None or name in self.allowed_tools


# ------------------------------------------------------------------------- bucle


def _function_calls(resp: Any) -> tuple[Any | None, list[Any]]:
    cands = getattr(resp, "candidates", None) or []
    if not cands or not cands[0].content:
        return None, []
    content = cands[0].content
    calls = [p.function_call for p in (content.parts or []) if getattr(p, "function_call", None)]
    return content, calls


def _text_of(resp: Any) -> str:
    cands = getattr(resp, "candidates", None) or []
    if not cands or not cands[0].content:
        return ""
    return "".join(
        p.text
        for p in (cands[0].content.parts or [])
        if getattr(p, "text", None) and not getattr(p, "thought", False)
    ).strip()


def _jsonable(obj: Any) -> dict[str, Any]:
    return json.loads(json.dumps(obj, ensure_ascii=False, default=str))


def _config(
    system: str,
    *,
    model: str,
    gen: GenerationSettings,
    timeout: float | None,
    force: list[str] | None = None,
    no_tools: bool = False,
) -> types.GenerateContentConfig:
    kwargs: dict[str, Any] = {
        "system_instruction": system,
        "temperature": gen.temperature,
        "max_output_tokens": gen.max_output_tokens,
        "automatic_function_calling": types.AutomaticFunctionCallingConfig(disable=True),
    }
    if gen.thinking and model.startswith("gemini-3"):
        kwargs["thinking_config"] = types.ThinkingConfig(thinking_level=AGENT_THINKING_LEVEL)
    if timeout is not None:
        kwargs["http_options"] = types.HttpOptions(timeout=max(1, int(timeout * 1000)))
    if not no_tools:
        kwargs["tools"] = [gen.tool()]
        if force:
            kwargs["tool_config"] = types.ToolConfig(
                function_calling_config=types.FunctionCallingConfig(
                    mode=types.FunctionCallingConfigMode.ANY, allowed_function_names=force
                )
            )
    return types.GenerateContentConfig(**kwargs)


async def _generate(
    llm: LLM,
    *,
    model: str,
    system: str,
    contents: list[types.Content],
    gen: GenerationSettings,
    clock: TurnClock,
    usage: Usage,
    force: list[str] | None = None,
    no_tools: bool = False,
) -> Any:
    """Una llamada al modelo con plazo: vencida = modelo no disponible (o plazo del turno)."""
    clock.check()
    timeout = clock.call_timeout()
    cfg = _config(system, model=model, gen=gen, timeout=timeout, force=force, no_tools=no_tools)
    try:
        call = llm.generate(model=model, contents=contents, config=cfg)
        resp = await (asyncio.wait_for(call, timeout) if timeout is not None else call)
    except TimeoutError as exc:
        if clock.expired():
            clock.hit = True
            raise TurnDeadlineExceeded from exc
        raise GeminiUnavailable("la llamada al modelo superó su plazo") from exc
    except GeminiUnavailable:
        # Cadena de respaldo sin respuesta: si fue porque se acabó el turno, es el plazo.
        rem = clock.remaining()
        if rem is not None and rem < 1.0:
            clock.hit = True
            raise TurnDeadlineExceeded from None
        raise
    except Exception as exc:
        if gen.thinking and _is_thinking_rejected(exc):
            gen.thinking = False  # el modelo no acepta el nivel de razonamiento: sin él
            return await _generate(
                llm,
                model=model,
                system=system,
                contents=contents,
                gen=gen,
                clock=clock,
                usage=usage,
                force=force,
                no_tools=no_tools,
            )
        if is_gemini_api_error(exc) or "timeout" in type(exc).__name__.lower():
            raise GeminiUnavailable(str(exc)) from exc
        raise
    usage.add(resp)
    return resp


async def _execute(
    runtime: ToolRuntime, name: str, args: dict[str, Any], gen: GenerationSettings, clock: TurnClock
) -> dict[str, Any]:
    if not gen.allows(name):
        # El nodo la apagó: no se ejecuta aunque el modelo la invente.
        return {"success": False, "error": TOOL_NOT_ENABLED}
    clock.check()  # pasado el plazo no se ejecuta nada (tampoco lo que escribe)
    remaining = clock.remaining()
    try:
        call = runtime.execute(name, args)
        result = await (asyncio.wait_for(call, remaining) if remaining is not None else call)
    except TimeoutError as exc:
        clock.hit = True
        raise TurnDeadlineExceeded from exc
    # Lo que ve el modelo: sin datos confidenciales y con errores genéricos.
    return model_view(name, redact_for_model(result), pause_bot=gen.pause_bot)


# herramientas de SOLO LECTURA sin efectos entre sí: en una misma ronda corren en paralelo.
# (`buscar_propiedades` no entra: actualiza el lead y registra vistas.)
PARALLEL_READS = frozenset(
    {
        "ver_propiedad",
        "info_inmobiliaria",
        "consultar_disponibilidad",
        "consultar_historial",
        "buscar_conocimiento",
    }
)
MAX_CALLS_PER_ROUND = 10
TOO_MANY_CALLS = (
    "No se ejecutó: demasiadas llamadas en una ronda. No repitas herramientas; contesta con lo "
    "que ya tienes."
)


async def _execute_round(
    runtime: ToolRuntime, calls: list[Any], gen: GenerationSettings, clock: TurnClock
) -> list[dict[str, Any]]:
    """Ejecuta las llamadas de una ronda EN SU ORDEN; los tramos seguidos de lecturas
    independientes van en paralelo. La traza queda en el orden de las llamadas.
     (~90 crear_escalacion en una ronda): pasadas MAX_CALLS_PER_ROUND, el resto no se
    ejecuta y el modelo lee por qué."""
    extra = calls[MAX_CALLS_PER_ROUND:]
    calls = calls[:MAX_CALLS_PER_ROUND]
    results: list[dict[str, Any]] = []
    i = 0
    while i < len(calls):
        j = i
        while j < len(calls) and (calls[j].name or "") in PARALLEL_READS:
            j += 1
        if j - i >= 2:
            group = calls[i:j]
            start = len(runtime.state.trace)
            results += await asyncio.gather(
                *(_execute(runtime, c.name or "", dict(c.args or {}), gen, clock) for c in group)
            )
            _reorder_trace(runtime.state.trace, start, group)
            i = j
            continue
        call = calls[i]
        results.append(await _execute(runtime, call.name or "", dict(call.args or {}), gen, clock))
        i += 1
    return results + [{"success": False, "error": TOO_MANY_CALLS} for _ in extra]


def _reorder_trace(trace: list[Any], start: int, group: list[Any]) -> None:
    """Las lecturas en paralelo terminan en cualquier orden: la traza vuelve al de las llamadas."""
    pending = trace[start:]
    ordered = []
    for call in group:
        key = (call.name or "", json.dumps(dict(call.args or {}), sort_keys=True, default=str))
        for n, entry in enumerate(pending):
            if (entry.name, json.dumps(entry.args, sort_keys=True, default=str)) == key:
                ordered.append(pending.pop(n))
                break
    trace[start:] = ordered + pending


async def run_tool_loop(
    *,
    llm: LLM,
    model: str,
    system: str,
    contents: list[types.Content],
    runtime: ToolRuntime,
    max_rounds: int,
    usage: Usage,
    force: list[str] | None = None,
    gen: GenerationSettings | None = None,
    clock: TurnClock | None = None,
    transcript: list | None = None,
) -> str:
    """Rondas manuales: modelo -> function_call -> ejecutar -> function_response -> modelo."""
    gen = gen or GenerationSettings(temperature=1.0)
    clock = clock or TurnClock(*llm_limits(llm))
    contents = list(contents)
    common = {"model": model, "system": system, "gen": gen, "clock": clock, "usage": usage}
    said: list[str] = []  # lo que el modelo YA escribió junto a una llamada (ver join_said)
    for round_no in range(max_rounds):
        resp = await _generate(
            llm, contents=contents, force=force if round_no == 0 else None, **common
        )
        content, calls = _function_calls(resp)
        if not calls or content is None:
            return _finish(transcript, contents, said, _text_of(resp))
        if _text_of(resp):
            said.append(_text_of(resp))
        contents.append(content)  # conserva thought_signature de Gemini 3
        results = await _execute_round(runtime, calls, gen, clock)
        if runtime.state.no_reply and no_reply_conflicts(runtime.state):
            # «sin respuesta» junto a algo que el cliente debe saber (en la misma ronda):
            # no vale; el modelo ve el rechazo y contesta.
            runtime.state.no_reply = None
            results = [
                {"success": False, "error": NO_REPLY_AFTER_ACTION}
                if (call.name or "") == "sin_respuesta"
                else result
                for call, result in zip(calls, results, strict=True)
            ]
        response_parts = [
            types.Part.from_function_response(name=call.name or "", response=_jsonable(result))
            for call, result in zip(calls, results, strict=True)
        ]
        contents.append(types.Content(role="user", parts=response_parts))
        if runtime.state.agent_paused or runtime.state.no_reply:
            # pausó la conversación (pausar_conversacion) o, decidió que este turno no
            # necesita respuesta (sin_respuesta): no hay nada que redactar.
            return ""

    # Se agotaron las rondas con tools pendientes: una última llamada solo para redactar.
    resp = await _generate(llm, contents=contents, no_tools=True, **common)
    return _finish(transcript, contents, said, _text_of(resp))


def _finish(transcript: list | None, contents: list, said: list[str], final: str) -> str:
    """Respuesta del turno = lo ya escrito en rondas con llamadas + el texto final (sin repetir).
    `transcript` (si viene) queda con la conversación del turno, herramientas incluidas, para la
    revisión de `review.py` sin volver a ejecutar nada."""
    if transcript is not None:
        transcript[:] = contents
    return join_said(said, final)
