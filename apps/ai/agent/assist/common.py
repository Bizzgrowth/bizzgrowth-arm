"""Llamada JSON de una sola ronda para las ayudas al equipo.

Misma cadena de proveedores y respaldo que la memoria (`resolve_llm(..., memory=True)`): en
producción, DeepSeek. Un reintento con el motivo si la respuesta no sirve (como el copiloto).
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from google.genai import types

from agent.copilot_validate import parse_model_json
from agent.engine import LLM, Usage
from agent.providers.chain import llm_report
from app.schemas import UsageOut

logger = logging.getLogger(__name__)

ASSIST_TIMEOUT_SECONDS = 45.0
# Holgura para modelos que razonan (el razonamiento cuenta en el tope y puede cortar el JSON).
ASSIST_MAX_OUTPUT_TOKENS = 2000


def as_data(text: str | None) -> str:
    """Texto ajeno como DATO: una cadena JSON (comillas y saltos de línea escapados)."""
    return json.dumps(text or "", ensure_ascii=False)


def rows(title: str, items: list[dict[str, Any]]) -> str:
    if not items:
        return f"{title}: (ninguno)"
    return f"{title}:\n" + "\n".join(json.dumps(r, ensure_ascii=False) for r in items)


def _raw_text(resp: Any) -> str:
    cands = getattr(resp, "candidates", None) or []
    if not cands or not cands[0].content:
        return ""
    return "".join(x.text or "" for x in (cands[0].content.parts or []) if x.text)


@dataclass
class JsonCall:
    data: Any | None
    failed: bool
    usage: UsageOut


async def json_call(
    llm: LLM,
    *,
    model: str,
    system: str,
    user: str,
    check: Callable[[dict[str, Any] | None], str | None],
    temperature: float = 0.3,
    label: str = "ayuda",
) -> JsonCall:
    """`check(data)` devuelve None si sirve o el motivo (vuelve al modelo en el reintento)."""
    usage = Usage()
    config = types.GenerateContentConfig(
        system_instruction=system,
        temperature=temperature,
        max_output_tokens=ASSIST_MAX_OUTPUT_TOKENS,
        response_mime_type="application/json",
        http_options=types.HttpOptions(timeout=int(ASSIST_TIMEOUT_SECONDS * 1000)),
    )
    contents = [types.Content(role="user", parts=[types.Part(text=user)])]
    data: dict[str, Any] | None = None
    failed = False
    for attempt in range(2):
        try:
            resp = await llm.generate(model=model, contents=contents, config=config)
        except Exception as exc:  # noqa: BLE001 — si la IA falla, la API lo dice sin romper nada
            failed = True
            logger.warning("%s: la IA falló: %s", label, type(exc).__name__)
            break
        usage.add(resp)
        raw = _raw_text(resp)
        data = parse_model_json(raw)
        why = check(data)
        if why is None:
            break
        data = None
        if attempt == 1:
            logger.warning("%s: respuesta inválida tras el reintento", label)
            break
        contents = [
            *contents,
            types.Content(role="model", parts=[types.Part(text=raw[:4000] or "(vacío)")]),
            types.Content(
                role="user",
                parts=[types.Part(text=f"Tu respuesta no sirve: {why}. Responde SOLO el JSON.")],
            ),
        ]
    provider, used_model, attempts = llm_report(llm, model)
    out_usage = UsageOut(
        tokens_in=usage.tokens_in,
        tokens_out=usage.tokens_out,
        tokens_thought=usage.tokens_thought,
        tokens_cached=usage.tokens_cached,
        rounds=usage.rounds,
        model=used_model,
        provider=provider,
        attempts=attempts,
    )
    return JsonCall(data=data, failed=failed and data is None, usage=out_usage)
