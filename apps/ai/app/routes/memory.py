"""POST /memory/summarize — resumen acumulado + perfil de UN lead (sin estado, sin base)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from agent.engine import LLM
from agent.summarizer import summarize
from app.config import Settings, get_settings
from app.deps import get_memory_llm, resolve_llm
from app.errors import ai_not_configured, ok
from app.schemas import SummarizeIn

router = APIRouter()


@router.post("/memory/summarize")
async def memory_summarize(
    payload: SummarizeIn,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    if not settings.ai_configured and payload.llm is None:
        raise ai_not_configured()
    if settings.ai_fake_mode:
        llm = None  # modo simulado: resumen determinista aunque venga cadena
    else:
        llm = resolve_llm(payload.llm, llm, memory=True)
        if llm is None:
            raise ai_not_configured()
    out = await summarize(payload, settings=settings, llm=llm)
    return ok(out.model_dump())
