"""Proveedores compatibles con la API de OpenAI (`/chat/completions`): DeepSeek y OpenAI.

El motor del agente habla en tipos de google-genai (`Content`, `Part`, `FunctionCall`). Este
adaptador traduce ida y vuelta para que el bucle de tools no cambie:

- `system_instruction` → mensaje `system`; `model` → `assistant` (texto y `tool_calls`);
  `function_response` → mensajes `tool` con el `tool_call_id` de la llamada que responden (en el
  mismo orden: el bucle responde las llamadas en el orden en que llegaron).
- Herramientas: el esquema de Gemini (`"type": "OBJECT"`) pasa a JSON Schema (`"object"`).
- Respuesta → `GenerateContentResponse` con el consumo en `usage_metadata` (salida sin el
  razonamiento + razonamiento aparte, como Gemini, para que `Usage` no lo cuente dos veces).
- Errores → `ProviderError` con `code` (estado HTTP) y `kind` (código corto, `errors.py`).

Perfiles (`profile`):

- `deepseek`: forzar una herramienta (`mode ANY`) no se acepta con razonamiento, así que esa
  llamada va SIN razonamiento (`thinking: disabled`); las demás con `reasoning_effort: low`. El
  razonamiento de una ronda con tools se devuelve en la siguiente (`reasoning_content`).
- `openai`: `max_completion_tokens` (no `max_tokens`). Los modelos de razonamiento (o1/o3/o4…,
  gpt-5…) no aceptan `temperature` y van con `reasoning_effort: low`; los demás, con temperatura y
  sin `reasoning_effort`. Si aun así el modelo rechaza un parámetro (400 «unsupported parameter»
  o «unsupported value»), se reintenta sin él y se recuerda para ese modelo.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

import httpx
from google.genai import types

from agent.providers.errors import ProviderError, error_detail, error_param, scrub
from app.constants import AGENT_CALL_TIMEOUT_SECONDS, AGENT_TURN_DEADLINE_SECONDS

DEEPSEEK_BASE_URL = "https://api.deepseek.com"
DEEPSEEK_DEFAULT_MODEL = "deepseek-flash"
# Razonamiento por defecto en DeepSeek (niveles low/high/max): bajo = rápido para WhatsApp.
DEEPSEEK_REASONING_EFFORT = "low"
OPENAI_BASE_URL = "https://api.openai.com/v1"
OPENAI_DEFAULT_MODEL = "gpt-5-mini"
OPENAI_REASONING_EFFORT = "low"
# Familias de razonamiento de OpenAI: sin `temperature`, con `reasoning_effort`.
_OPENAI_REASONING_RE = re.compile(r"^(o\d|gpt-5)", re.IGNORECASE)
# Parámetros de nivel superior que se pueden quitar si el modelo los rechaza.
_DROPPABLE = frozenset(
    {"temperature", "reasoning_effort", "thinking", "max_tokens", "response_format", "tool_choice"}
)
_UNSUPPORTED_RE = re.compile(r"unsupported (parameter|value)|not supported|unrecognized", re.I)

# Compatibilidad: así se llamaba el error antes de F2.
ProviderHTTPError = ProviderError


def is_openai_reasoning_model(model: str) -> bool:
    return bool(_OPENAI_REASONING_RE.match(model.strip()))


# ------------------------------------------------------------------------- esquemas


def json_schema(schema: Any) -> Any:
    """Esquema de Gemini (tipos en MAYÚSCULA, `nullable`) → JSON Schema estándar."""
    if schema is None:
        return {"type": "object", "properties": {}}
    if hasattr(schema, "model_dump"):
        schema = schema.model_dump(exclude_none=True, mode="json")
    if isinstance(schema, list):
        return [json_schema(s) for s in schema]
    if not isinstance(schema, dict):
        return schema
    out: dict[str, Any] = {}
    for key, value in schema.items():
        if key == "type" and isinstance(value, str):
            out["type"] = value.lower()
        elif key == "properties" and isinstance(value, dict):
            out["properties"] = {k: json_schema(v) for k, v in value.items()}
        elif key == "items":
            out["items"] = json_schema(value)
        elif key in ("any_of", "anyOf"):
            out["anyOf"] = json_schema(value)
        elif key == "nullable" or key == "required" and not value:
            continue
        else:
            out[key] = value
    if schema.get("nullable") and isinstance(out.get("type"), str):
        out["type"] = [out["type"], "null"]
    return out


def tools_of(config: types.GenerateContentConfig) -> list[dict[str, Any]]:
    tools: list[dict[str, Any]] = []
    for tool in config.tools or []:
        for fd in getattr(tool, "function_declarations", None) or []:
            tools.append(
                {
                    "type": "function",
                    "function": {
                        "name": fd.name,
                        "description": fd.description or "",
                        "parameters": json_schema(fd.parameters),
                    },
                }
            )
    return tools


def forced_names(config: types.GenerateContentConfig) -> list[str]:
    fcc = config.tool_config.function_calling_config if config.tool_config else None
    if fcc is None or fcc.mode is None or str(fcc.mode.value).upper() != "ANY":
        return []
    return list(fcc.allowed_function_names or [])


# ------------------------------------------------------------------------- mensajes


def to_messages(
    system: str, contents: list[types.Content], *, reasoning: bool = True
) -> list[dict[str, Any]]:
    """Historial de google-genai → mensajes de chat. Los ids de llamada se conservan o se crean.

    `reasoning`: devolver el razonamiento de las rondas con tools (`reasoning_content`, DeepSeek).
    """
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}] if system else []
    pending_ids: list[str] = []  # llamadas de la última ronda del modelo aún sin respuesta
    for content in contents:
        parts = content.parts or []
        if (content.role or "user") == "model":
            text = "".join(p.text or "" for p in parts if p.text and not p.thought)
            thought_text = "".join(p.text or "" for p in parts if p.text and p.thought)
            calls = []
            pending_ids = []
            for p in parts:
                fc = p.function_call
                if fc is None:
                    continue
                call_id = fc.id or f"call_{uuid.uuid4().hex[:16]}"
                pending_ids.append(call_id)
                calls.append(
                    {
                        "id": call_id,
                        "type": "function",
                        "function": {
                            "name": fc.name or "",
                            "arguments": json.dumps(dict(fc.args or {}), ensure_ascii=False),
                        },
                    }
                )
            msg: dict[str, Any] = {"role": "assistant", "content": text}
            if calls:
                msg["tool_calls"] = calls
                if reasoning:
                    # DeepSeek en modo razonamiento exige `reasoning_content` en TODA ronda con
                    # tools (vacío si esa ronda fue forzada sin razonamiento o la hizo otro
                    # proveedor).
                    msg["reasoning_content"] = thought_text
            messages.append(msg)
            continue
        text_parts: list[str] = []
        for p in parts:
            fr = p.function_response
            if fr is not None:
                call_id = fr.id or (
                    pending_ids.pop(0) if pending_ids else f"call_{uuid.uuid4().hex[:16]}"
                )
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": json.dumps(fr.response or {}, ensure_ascii=False, default=str),
                    }
                )
            elif p.text:
                text_parts.append(p.text)
        if text_parts:
            messages.append({"role": "user", "content": "".join(text_parts)})
    return messages


def to_response(data: dict[str, Any]) -> types.GenerateContentResponse:
    choices = data.get("choices") or []
    msg = (choices[0] or {}).get("message") or {} if choices else {}
    parts: list[types.Part] = []
    reasoning = msg.get("reasoning_content")
    if isinstance(reasoning, str) and reasoning.strip():
        parts.append(types.Part(text=reasoning, thought=True))
    content = msg.get("content")
    if isinstance(content, str) and content.strip():
        parts.append(types.Part(text=content))
    for call in msg.get("tool_calls") or []:
        fn = call.get("function") or {}
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except json.JSONDecodeError:
            args = {}
        parts.append(
            types.Part(
                function_call=types.FunctionCall(
                    id=call.get("id"),
                    name=fn.get("name") or "",
                    args=args if isinstance(args, dict) else {},
                )
            )
        )
    usage = data.get("usage") or {}
    details = usage.get("completion_tokens_details") or {}
    thought = int(details.get("reasoning_tokens") or 0)
    completion = int(usage.get("completion_tokens") or 0)
    cached = usage.get("prompt_cache_hit_tokens")
    if cached is None:
        cached = (usage.get("prompt_tokens_details") or {}).get("cached_tokens")
    return types.GenerateContentResponse(
        candidates=[
            types.Candidate(
                content=types.Content(role="model", parts=parts or [types.Part(text="")])
            )
        ],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=int(usage.get("prompt_tokens") or 0),
            candidates_token_count=max(0, completion - thought),
            thoughts_token_count=thought,
            cached_content_token_count=int(cached or 0),
        ),
    )


# --------------------------------------------------------------------------- cliente


class OpenAICompatLLM:
    """Implementa el protocolo `LLM` del motor contra una API compatible con OpenAI."""

    call_timeout_seconds: float | None = AGENT_CALL_TIMEOUT_SECONDS
    turn_deadline_seconds: float | None = AGENT_TURN_DEADLINE_SECONDS

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str | None = None,
        profile: str = "deepseek",
        reasoning_effort: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.provider = profile
        self._key = api_key
        default_base = OPENAI_BASE_URL if profile == "openai" else DEEPSEEK_BASE_URL
        self._base = (base_url or default_base).rstrip("/")
        default_effort = (
            OPENAI_REASONING_EFFORT if profile == "openai" else DEEPSEEK_REASONING_EFFORT
        )
        self._effort = reasoning_effort or default_effort
        # Parámetros que cada modelo rechazó (400): no se vuelven a enviar en este proceso.
        self._dropped: dict[str, set[str]] = {}
        self._client = client or httpx.AsyncClient(
            timeout=httpx.Timeout(AGENT_CALL_TIMEOUT_SECONDS, connect=10.0),
            limits=httpx.Limits(max_connections=50, max_keepalive_connections=20),
        )

    def __repr__(self) -> str:  # nunca la clave
        return f"OpenAICompatLLM(provider={self.provider!r}, base={self._base!r})"

    def body(
        self, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> dict[str, Any]:
        system = config.system_instruction
        openai = self.provider == "openai"
        reasoning_model = openai and is_openai_reasoning_model(model)
        body: dict[str, Any] = {
            "model": model,
            "messages": to_messages(
                system if isinstance(system, str) else "", contents, reasoning=not openai
            ),
        }
        if config.temperature is not None and not reasoning_model:
            body["temperature"] = config.temperature
        if config.max_output_tokens:
            body["max_completion_tokens" if openai else "max_tokens"] = config.max_output_tokens
        if config.response_mime_type == "application/json":
            body["response_format"] = {"type": "json_object"}
        tools = tools_of(config)
        forced = forced_names(config)
        if tools:
            if forced:
                tools = [t for t in tools if t["function"]["name"] in forced] or tools
            body["tools"] = tools
        if forced and tools:
            body["tool_choice"] = (
                {"type": "function", "function": {"name": forced[0]}}
                if len(forced) == 1
                else "required"
            )
        if openai:
            if reasoning_model and self._effort:
                body["reasoning_effort"] = self._effort
        elif forced and tools:
            body["thinking"] = {"type": "disabled"}  # DeepSeek: forzar exige sin razonamiento
        elif self._effort:
            body["reasoning_effort"] = self._effort
        for param in self._dropped.get(model, ()):
            body.pop(param, None)
        return body

    def _unsupported(self, res: httpx.Response, body: dict[str, Any]) -> str | None:
        """Parámetro que el modelo rechazó con 400 (para reintentar sin él), si se sabe cuál."""
        if res.status_code != 400:
            return None
        detail = error_detail(res)
        if not _UNSUPPORTED_RE.search(detail):
            return None
        param = error_param(res)
        if param in _DROPPABLE and param in body:
            return param
        return next((p for p in _DROPPABLE if p in body and f"'{p}'" in detail), None)

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> types.GenerateContentResponse:
        timeout = None
        if config.http_options is not None and config.http_options.timeout:
            timeout = config.http_options.timeout / 1000
        body = self.body(model, contents, config)
        for _ in range(3):  # a lo sumo dos parámetros rechazados por llamada
            res = await self._client.post(
                f"{self._base}/chat/completions",
                json=body,
                headers={"Authorization": f"Bearer {self._key}"},
                timeout=timeout if timeout else httpx.USE_CLIENT_DEFAULT,
            )
            param = self._unsupported(res, body)
            if param is None:
                break
            self._dropped.setdefault(model, set()).add(param)
            body.pop(param, None)
        if res.status_code >= 400:
            raise ProviderError(res.status_code, scrub(error_detail(res), self._key))
        return to_response(res.json())
