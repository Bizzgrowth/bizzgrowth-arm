"""Proveedor puente (`AI_PROVIDER=bridge`, SOLO desarrollo): el "modelo" es otro agente.

En vez de llamar a Gemini, cada petición de modelo se escribe como JSON en
`AI_BRIDGE_DIR/requests/<id>.json` (system prompt, historial completo de la llamada,
herramientas con su esquema, resultados de herramientas, configuración) y se espera la
respuesta en `AI_BRIDGE_DIR/responses/<id>.json`, con el mismo contenido que devolvería el
modelo: texto y/o llamadas a herramientas. Formato documentado en docs/api/ai-service.md §D.

`Settings` impide arrancar en modo puente fuera de ENV=development|test (nunca en producción).
"""

from __future__ import annotations

import asyncio
import datetime as dt
import itertools
import json
import os
import time
import uuid
from pathlib import Path
from typing import Any

from google.genai import types

BRIDGE_FORMAT = "inmobiliaria-bridge/1"
POLL_SECONDS = 0.2

_counter = itertools.count(1)


class BridgeTimeout(Exception):
    """Nadie respondió la petición a tiempo (el motor lo trata como modelo no disponible)."""

    code = 504


class BridgeModelError(Exception):
    """La respuesta del puente simula un error del proveedor (`{"error": {...}}`)."""

    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code


class BridgeFormatError(Exception):
    """La respuesta no tiene el formato esperado."""


# ----------------------------------------------------------------------------- serialización


def _schema_dict(schema: Any) -> Any:
    if schema is None:
        return None
    if hasattr(schema, "model_dump"):
        return schema.model_dump(exclude_none=True, mode="json")
    return schema


def serialize_part(part: types.Part) -> dict[str, Any]:
    if part.function_call is not None:
        fc = part.function_call
        return {"function_call": {"name": fc.name or "", "args": dict(fc.args or {})}}
    if part.function_response is not None:
        fr = part.function_response
        return {"function_response": {"name": fr.name or "", "response": fr.response or {}}}
    return {"text": part.text or ""}


def serialize_contents(contents: list[types.Content]) -> list[dict[str, Any]]:
    return [
        {"role": c.role or "user", "parts": [serialize_part(p) for p in (c.parts or [])]}
        for c in contents
    ]


def serialize_config(config: types.GenerateContentConfig) -> dict[str, Any]:
    tools: list[dict[str, Any]] = []
    for tool in config.tools or []:
        for fd in getattr(tool, "function_declarations", None) or []:
            tools.append(
                {
                    "name": fd.name,
                    "description": fd.description,
                    "parameters": _schema_dict(fd.parameters),
                }
            )
    tool_config: dict[str, Any] | None = None
    fcc = config.tool_config.function_calling_config if config.tool_config else None
    if fcc is not None:
        tool_config = {
            "mode": str(fcc.mode.value if fcc.mode is not None else "AUTO"),
            "allowed_function_names": list(fcc.allowed_function_names or []),
        }
    system = config.system_instruction
    return {
        "system_instruction": system if isinstance(system, str) else str(system or ""),
        "tools": tools,
        "tool_config": tool_config,
        "generation_config": {
            "temperature": config.temperature,
            "max_output_tokens": config.max_output_tokens,
            "response_mime_type": config.response_mime_type,
        },
    }


def build_request(
    request_id: str, model: str, contents: list[types.Content], config: types.GenerateContentConfig
) -> dict[str, Any]:
    cfg = serialize_config(config)
    return {
        "format": BRIDGE_FORMAT,
        "id": request_id,
        "created_at": dt.datetime.now(dt.UTC).isoformat(),
        "model": model,
        "purpose": "agent" if cfg["tools"] else "text",
        **cfg,
        "contents": serialize_contents(contents),
        "response_format": {
            "parts": "[{text} | {function_call: {name, args}}] (en el orden del modelo)",
            "usage": "opcional {prompt_tokens, output_tokens}",
            "error": "opcional {code, message}: simula un fallo del proveedor",
        },
    }


# ---------------------------------------------------------------------------- respuesta


def parse_response(data: Any) -> types.GenerateContentResponse:
    """Convierte la respuesta del puente en un `GenerateContentResponse` de google-genai."""
    if not isinstance(data, dict):
        raise BridgeFormatError("la respuesta debe ser un objeto JSON")
    err = data.get("error")
    if err:
        code = int(err.get("code", 503)) if isinstance(err, dict) else 503
        message = str(err.get("message", "error simulado")) if isinstance(err, dict) else str(err)
        raise BridgeModelError(code, message)

    raw_parts: list[Any] = list(data.get("parts") or [])
    # Atajos: {"text": "..."} y/o {"function_calls": [{name, args}]}.
    if not raw_parts:
        if isinstance(data.get("text"), str):
            raw_parts.append({"text": data["text"]})
        for fc in data.get("function_calls") or []:
            raw_parts.append({"function_call": fc})
    parts: list[types.Part] = []
    for raw in raw_parts:
        if not isinstance(raw, dict):
            raise BridgeFormatError("cada parte debe ser un objeto")
        if "function_call" in raw:
            fc = raw["function_call"] or {}
            name = fc.get("name")
            if not isinstance(name, str) or not name:
                raise BridgeFormatError("function_call.name es obligatorio")
            args = fc.get("args") or {}
            if not isinstance(args, dict):
                raise BridgeFormatError("function_call.args debe ser un objeto")
            parts.append(types.Part(function_call=types.FunctionCall(name=name, args=args)))
        elif "text" in raw:
            parts.append(types.Part(text=str(raw["text"])))
        else:
            raise BridgeFormatError("parte sin text ni function_call")
    if not parts:
        raise BridgeFormatError("la respuesta no tiene partes")
    usage = data.get("usage") or {}
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=parts))],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=int(usage.get("prompt_tokens", 0) or 0),
            candidates_token_count=int(usage.get("output_tokens", 0) or 0),
        ),
    )


# ------------------------------------------------------------------------------- cliente


def _write_atomic(path: Path, payload: dict[str, Any]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), "utf-8")
    os.replace(tmp, path)


class BridgeLLM:
    """Implementa el protocolo `LLM` del motor escribiendo/leyendo archivos JSON."""

    # Sin plazos de quien responde es otra persona/agente (espera propia de `timeout`).
    call_timeout_seconds: float | None = None
    turn_deadline_seconds: float | None = None

    def __init__(self, directory: str, timeout_seconds: float = 300.0) -> None:
        self.root = Path(directory)
        self.requests = self.root / "requests"
        self.responses = self.root / "responses"
        self.timeout = timeout_seconds
        self.requests.mkdir(parents=True, exist_ok=True)
        self.responses.mkdir(parents=True, exist_ok=True)

    def new_id(self) -> str:
        stamp = dt.datetime.now(dt.UTC).strftime("%Y%m%dT%H%M%S")
        return f"{stamp}-{next(_counter):05d}-{uuid.uuid4().hex[:8]}"

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> Any:
        request_id = self.new_id()
        _write_atomic(
            self.requests / f"{request_id}.json",
            build_request(request_id, model, contents, config),
        )
        target = self.responses / f"{request_id}.json"
        deadline = time.monotonic() + self.timeout
        while time.monotonic() < deadline:
            if target.exists():
                try:
                    data = json.loads(target.read_text("utf-8"))
                except (OSError, ValueError):
                    await asyncio.sleep(POLL_SECONDS)  # escritura a medias: reintentar
                    continue
                return parse_response(data)
            await asyncio.sleep(POLL_SECONDS)
        raise BridgeTimeout(f"puente: sin respuesta para {request_id} en {self.timeout:.0f}s")
