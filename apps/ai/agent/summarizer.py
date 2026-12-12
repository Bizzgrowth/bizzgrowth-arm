"""`/memory/summarize`: actualiza el resumen acumulado y el perfil de UN lead sin perder datos.

La API lo llama cuando hay mensajes que salen de la ventana reciente sin estar resumidos.
Garantías:
- El perfil nuevo se FUSIONA con el anterior (`merge_profile`): nada se borra por omisión.
- Si el modelo falla, devuelve algo inválido o un resumen sospechosamente más corto que el
  anterior, se usa/añade el resumen determinista (`fallback_summary`): lo ya resumido se conserva.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from google.genai import types

from agent.engine import LLM, GeminiUnavailable, Usage, is_gemini_api_error
from agent.memory import (
    SUMMARY_SYSTEM,
    build_summary_input,
    fallback_summary,
    merge_profile,
    normalize_profile,
)
from agent.providers.chain import llm_report
from app.config import Settings
from app.schemas import SummarizeIn, SummarizeOut, UsageOut

logger = logging.getLogger(__name__)

# Plazo total del resumen (la API espera 60 s): con cadena se reparte entre los eslabones.
SUMMARY_TIMEOUT_SECONDS = 50.0

# Tope de lo que se persiste (el prompt usa solo el final, `memory_summary_max_chars`).
SUMMARY_STORE_MAX_CHARS = 20_000
_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def _parse(text: str) -> dict[str, Any] | None:
    raw = _FENCE.sub("", (text or "").strip())
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        # strict=False: tolera saltos de línea literales dentro de strings (pasa con LLMs).
        data = json.loads(raw[start : end + 1], strict=False)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _messages(payload: SummarizeIn) -> list[dict[str, Any]]:
    return [m.model_dump() for m in payload.messages]


async def summarize(payload: SummarizeIn, *, settings: Settings, llm: LLM | None) -> SummarizeOut:
    msgs = _messages(payload)
    previous = (payload.previous_summary or "").strip()
    limit = SUMMARY_STORE_MAX_CHARS
    if llm is None:  # modo simulado: determinista y sin pérdida
        return SummarizeOut(
            summary=fallback_summary(previous, msgs, limit),
            profile=normalize_profile(payload.profile),
            usage=UsageOut(model="fake"),
        )

    usage = Usage()
    config = types.GenerateContentConfig(
        system_instruction=SUMMARY_SYSTEM,
        temperature=0,
        max_output_tokens=2048,
        response_mime_type="application/json",
        http_options=types.HttpOptions(timeout=int(SUMMARY_TIMEOUT_SECONDS * 1000)),
    )
    contents = [
        types.Content(
            role="user",
            parts=[types.Part(text=build_summary_input(previous, payload.profile, msgs))],
        )
    ]
    data: dict[str, Any] | None = None
    try:
        resp = await llm.generate(model=settings.memory_model, contents=contents, config=config)
        usage.add(resp)
        cands = getattr(resp, "candidates", None) or []
        text = ""
        if cands and cands[0].content:
            text = "".join(p.text or "" for p in (cands[0].content.parts or []) if p.text)
        data = _parse(text)
    except Exception as exc:  # noqa: BLE001 — un resumen fallido nunca debe perder memoria
        unavailable = isinstance(exc, GeminiUnavailable) or is_gemini_api_error(exc)
        level = logging.WARNING if unavailable else logging.ERROR
        logger.log(level, "resumen de memoria falló: %s", type(exc).__name__)

    provider, model, attempts = llm_report(llm, settings.memory_model)
    out_usage = UsageOut(
        tokens_in=usage.tokens_in,
        tokens_out=usage.tokens_out,
        tokens_thought=usage.tokens_thought,
        tokens_cached=usage.tokens_cached,
        rounds=usage.rounds,
        model=model,
        provider=provider,
        attempts=attempts,
    )
    summary = str((data or {}).get("summary") or "").strip()
    if not summary:
        return SummarizeOut(
            summary=fallback_summary(previous, msgs, limit),
            profile=normalize_profile(payload.profile),
            usage=out_usage,
            fallback=True,
        )
    # Un resumen mucho más corto que el anterior probablemente perdió datos: se conserva el
    # anterior completo y se agrega el nuevo.
    if previous and len(summary) < len(previous) * 0.5:
        summary = f"{previous}\n{summary}"
    if len(summary) > limit:
        summary = "[…]\n" + summary[-limit:]
    profile = merge_profile(payload.profile, (data or {}).get("profile") or {})
    return SummarizeOut(summary=summary, profile=profile, usage=out_usage)
