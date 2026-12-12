"""POST /copilot/run — copiloto del equipo por WhatsApp (sin estado, sin base)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from agent.copilot import run_copilot
from agent.copilot_web import run_web_answer
from agent.engine import LLM
from app.config import Settings, get_settings
from app.copilot_schemas import CopilotRunIn
from app.copilot_web_schemas import WebAnswerIn
from app.deps import get_memory_llm, resolve_llm
from app.errors import ai_not_configured, ok

router = APIRouter()


@router.post("/copilot/run")
async def copilot_run(
    payload: CopilotRunIn,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    if not settings.ai_configured and payload.llm is None:
        raise ai_not_configured()
    if settings.ai_fake_mode:
        llm = None  # modo simulado: respuesta determinista
    else:
        # Misma cadena de proveedores y respaldo que la memoria (plazo por eslabón más largo).
        llm = resolve_llm(payload.llm, llm, memory=True)
        if llm is None:
            raise ai_not_configured()
    out = await run_copilot(payload, settings=settings, llm=llm)
    return ok(out.model_dump())


@router.post("/copilot/web-answer")
async def copilot_web_answer(
    payload: WebAnswerIn,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    """Respuesta con fuentes de internet (texto ajeno = DATO; solo el copiloto del equipo)."""
    if not settings.ai_configured and payload.llm is None:
        raise ai_not_configured()
    if settings.ai_fake_mode:
        llm = None
    else:
        llm = resolve_llm(payload.llm, llm, memory=True)
        if llm is None:
            raise ai_not_configured()
    out = await run_web_answer(payload, settings=settings, llm=llm)
    return ok(out.model_dump())
