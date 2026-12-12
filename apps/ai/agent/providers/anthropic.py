"""Proveedor Anthropic: adaptador NATIVO de la Messages API (`POST /v1/messages`), con httpx.

Formato verificado en la documentación oficial (platform.claude.com/docs):

- Cabeceras `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`.
- `system` va aparte (bloque de texto con `cache_control` para cachear tools + sistema);
  `max_tokens` es obligatorio; `messages` alterna `user`/`assistant` y el último es del usuario
  (los modelos actuales rechazan el «prefill» de un último mensaje del asistente).
- Herramientas `{name, description, input_schema}`; forzar = `tool_choice` `{type: "tool", name}`
  (una) o `{type: "any"}` (varias). Opus 5.5 / Sonnet 5.5 rechazan forzar (400): se reintenta con
  `auto` y solo las herramientas forzadas, y se recuerda para ese modelo.
- Respuesta: bloques `text`, `tool_use` (`id`, `name`, `input`) y `thinking`/`redacted_thinking`.
  El razonamiento está encendido por defecto y sus bloques (con `signature`) se DEBEN devolver
  intactos en la siguiente ronda del bucle de tools: se guardan como `Part(thought=True)` con la
  firma marcada `anthropic:` para que solo vuelvan a Anthropic (Gemini y los demás los ignoran).
- Sin `temperature`: los modelos actuales (Haiku/Sonnet/Opus 5.x, Opus 4.7+) devuelven 400 con
  cualquier valor no predeterminado. El esfuerzo va en `output_config.effort` (`low` para chat);
  si un modelo no lo acepta, se reintenta sin él.
- Consumo: `input_tokens` (sin caché) + `cache_read_input_tokens` + `cache_creation_input_tokens`
  = entrada total (como Gemini); `cache_read_input_tokens` = parte en caché.
- Errores `{"type": "error", "error": {"type", "message"}}`: 401/403 clave, 429 límite, 400 con
  «credit balance»/«spend limit» = saldo, 500/529 caído.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

import httpx
from google.genai import types

from agent.providers.errors import ProviderError, error_detail, scrub
from agent.providers.openai_compat import forced_names, json_schema
from app.constants import AGENT_CALL_TIMEOUT_SECONDS, AGENT_TURN_DEADLINE_SECONDS

ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1"
ANTHROPIC_VERSION = "2023-06-01"
ANTHROPIC_DEFAULT_MODEL = "claude-haiku-5-5"
ANTHROPIC_EFFORT = "low"
DEFAULT_MAX_TOKENS = 4096
# Firma de un bloque de razonamiento de Anthropic dentro de `Part.thought_signature`.
SIGNATURE_PREFIX = b"anthropic:"
REDACTED_PREFIX = b"anthropic-redacted:"
_ID_RE = re.compile(r"[^a-zA-Z0-9_-]")
_FORCE_REJECTED_RE = re.compile(r"tool_choice|forced tool", re.IGNORECASE)
_EFFORT_REJECTED_RE = re.compile(r"effort|output_config", re.IGNORECASE)


def _tool_id(raw: str | None) -> str:
    clean = _ID_RE.sub("_", raw or "")
    return clean or f"toolu_{uuid.uuid4().hex[:20]}"


def _thinking_block(part: types.Part) -> dict[str, Any] | None:
    sig = part.thought_signature or b""
    if sig.startswith(REDACTED_PREFIX):
        return {"type": "redacted_thinking", "data": sig[len(REDACTED_PREFIX) :].decode()}
    if sig.startswith(SIGNATURE_PREFIX):
        return {
            "type": "thinking",
            "thinking": part.text or "",
            "signature": sig[len(SIGNATURE_PREFIX) :].decode(),
        }
    return None  # razonamiento de otro proveedor: Anthropic no lo puede leer


def tools_of(config: types.GenerateContentConfig) -> list[dict[str, Any]]:
    tools: list[dict[str, Any]] = []
    for tool in config.tools or []:
        for fd in getattr(tool, "function_declarations", None) or []:
            schema = json_schema(fd.parameters)
            if not isinstance(schema, dict) or schema.get("type") != "object":
                schema = {"type": "object", "properties": {}}
            tools.append(
                {"name": fd.name, "description": fd.description or "", "input_schema": schema}
            )
    return tools


def to_messages(contents: list[types.Content]) -> list[dict[str, Any]]:
    """Historial de google-genai → mensajes de Anthropic (bloques; mismo rol seguido = uno)."""
    messages: list[dict[str, Any]] = []
    pending_ids: list[str] = []

    def push(role: str, blocks: list[dict[str, Any]]) -> None:
        if not blocks:
            return
        if messages and messages[-1]["role"] == role:
            messages[-1]["content"].extend(blocks)
        else:
            messages.append({"role": role, "content": blocks})

    for content in contents:
        parts = content.parts or []
        if (content.role or "user") == "model":
            blocks: list[dict[str, Any]] = []
            pending_ids = []
            for p in parts:
                if p.thought:
                    block = _thinking_block(p)
                    if block:
                        blocks.append(block)
                elif p.function_call is not None:
                    call_id = _tool_id(p.function_call.id)
                    pending_ids.append(call_id)
                    blocks.append(
                        {
                            "type": "tool_use",
                            "id": call_id,
                            "name": p.function_call.name or "",
                            "input": dict(p.function_call.args or {}),
                        }
                    )
                elif p.text and p.text.strip():
                    blocks.append({"type": "text", "text": p.text})
            push("assistant", blocks)
            continue
        results: list[dict[str, Any]] = []
        texts: list[dict[str, Any]] = []
        for p in parts:
            fr = p.function_response
            if fr is not None:
                call_id = _tool_id(fr.id) if fr.id else (pending_ids.pop(0) if pending_ids else "")
                results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": call_id or _tool_id(None),
                        "content": json.dumps(fr.response or {}, ensure_ascii=False, default=str),
                    }
                )
            elif p.text and p.text.strip():
                texts.append({"type": "text", "text": p.text})
        push("user", results + texts)  # los tool_result van PRIMERO
    return messages


def to_response(data: dict[str, Any]) -> types.GenerateContentResponse:
    parts: list[types.Part] = []
    for block in data.get("content") or []:
        kind = block.get("type")
        if kind == "text" and (block.get("text") or "").strip():
            parts.append(types.Part(text=block["text"]))
        elif kind == "tool_use":
            args = block.get("input")
            parts.append(
                types.Part(
                    function_call=types.FunctionCall(
                        id=block.get("id"),
                        name=block.get("name") or "",
                        args=args if isinstance(args, dict) else {},
                    )
                )
            )
        elif kind == "thinking":
            sig = SIGNATURE_PREFIX + str(block.get("signature") or "").encode()
            parts.append(
                types.Part(text=block.get("thinking") or "", thought=True, thought_signature=sig)
            )
        elif kind == "redacted_thinking":
            sig = REDACTED_PREFIX + str(block.get("data") or "").encode()
            parts.append(types.Part(text="", thought=True, thought_signature=sig))
    usage = data.get("usage") or {}
    cached = int(usage.get("cache_read_input_tokens") or 0)
    created = int(usage.get("cache_creation_input_tokens") or 0)
    return types.GenerateContentResponse(
        candidates=[
            types.Candidate(
                content=types.Content(role="model", parts=parts or [types.Part(text="")])
            )
        ],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=int(usage.get("input_tokens") or 0) + cached + created,
            # Anthropic no separa el razonamiento en el consumo: va todo como salida.
            candidates_token_count=int(usage.get("output_tokens") or 0),
            thoughts_token_count=0,
            cached_content_token_count=cached,
        ),
    )


class AnthropicLLM:
    """Implementa el protocolo `LLM` del motor contra la Messages API de Anthropic."""

    provider = "anthropic"
    call_timeout_seconds: float | None = AGENT_CALL_TIMEOUT_SECONDS
    turn_deadline_seconds: float | None = AGENT_TURN_DEADLINE_SECONDS

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str | None = None,
        effort: str | None = ANTHROPIC_EFFORT,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._key = api_key
        self._base = (base_url or ANTHROPIC_BASE_URL).rstrip("/")
        self._effort = effort
        # Lo que cada modelo rechazó (400): no se vuelve a enviar en este proceso.
        self._no_force: set[str] = set()
        self._no_effort: set[str] = set()
        self._client = client or httpx.AsyncClient(
            timeout=httpx.Timeout(AGENT_CALL_TIMEOUT_SECONDS, connect=10.0),
            limits=httpx.Limits(max_connections=50, max_keepalive_connections=20),
        )

    def __repr__(self) -> str:  # nunca la clave
        return f"AnthropicLLM(base={self._base!r})"

    def body(
        self, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> dict[str, Any]:
        system = config.system_instruction
        body: dict[str, Any] = {
            "model": model,
            "max_tokens": config.max_output_tokens or DEFAULT_MAX_TOKENS,
            "messages": to_messages(contents),
        }
        if isinstance(system, str) and system.strip():
            body["system"] = [
                {"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}
            ]
        tools = tools_of(config)
        forced = forced_names(config)
        if tools:
            if forced:
                tools = [t for t in tools if t["name"] in forced] or tools
            body["tools"] = tools
            if forced and model not in self._no_force:
                body["tool_choice"] = (
                    {"type": "tool", "name": forced[0]} if len(forced) == 1 else {"type": "any"}
                )
        if self._effort and model not in self._no_effort:
            body["output_config"] = {"effort": self._effort}
        return body

    def _retry_without(self, model: str, res: httpx.Response, body: dict[str, Any]) -> bool:
        """400 por algo que este modelo no acepta (forzar herramienta, esfuerzo): sin ello."""
        if res.status_code != 400:
            return False
        detail = error_detail(res)
        if "tool_choice" in body and _FORCE_REJECTED_RE.search(detail):
            self._no_force.add(model)
            body.pop("tool_choice")
            return True
        if "output_config" in body and _EFFORT_REJECTED_RE.search(detail):
            self._no_effort.add(model)
            body.pop("output_config")
            return True
        return False

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> types.GenerateContentResponse:
        timeout = None
        if config.http_options is not None and config.http_options.timeout:
            timeout = config.http_options.timeout / 1000
        body = self.body(model, contents, config)
        headers = {
            "x-api-key": self._key,
            "anthropic-version": ANTHROPIC_VERSION,
            "content-type": "application/json",
        }
        for _ in range(3):
            res = await self._client.post(
                f"{self._base}/messages",
                json=body,
                headers=headers,
                timeout=timeout if timeout else httpx.USE_CLIENT_DEFAULT,
            )
            if not self._retry_without(model, res, body):
                break
        if res.status_code >= 400:
            raise ProviderError(res.status_code, scrub(error_detail(res), self._key))
        return to_response(res.json())
