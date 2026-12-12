"""Ayudas al EQUIPO: `/inbox/suggest-reply` y `/voice/summary` (sin estado)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from agent.assist.suggest_reply import suggest_reply
from agent.assist.voice_summary import summarize_voice
from agent.engine import LLM
from app.assist_schemas import SuggestReplyIn, VoiceSummaryIn
from app.config import Settings, get_settings
from app.deps import get_memory_llm, resolve_llm
from app.errors import ai_not_configured, ok
from app.schemas import LLMConfigIn

router = APIRouter()


def _llm(settings: Settings, chain: LLMConfigIn | None, llm: LLM | None) -> LLM | None:
    """Cadena de la memoria (DeepSeek en producción); None = modo simulado."""
    if not settings.ai_configured and chain is None:
        raise ai_not_configured()
    if settings.ai_fake_mode:
        return None
    resolved = resolve_llm(chain, llm, memory=True)
    if resolved is None:
        raise ai_not_configured()
    return resolved


@router.post("/inbox/suggest-reply")
async def inbox_suggest_reply(
    payload: SuggestReplyIn,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    out = await suggest_reply(payload, settings=settings, llm=_llm(settings, payload.llm, llm))
    return ok(out.model_dump())


@router.post("/voice/summary")
async def voice_summary(
    payload: VoiceSummaryIn,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    out = await summarize_voice(payload, settings=settings, llm=_llm(settings, payload.llm, llm))
    return ok(out.model_dump())
