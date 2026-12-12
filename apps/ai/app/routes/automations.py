"""POST /automations/followup y /automations/survey-reply: sin estado, sin base."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from agent.automations import draft_followup, interpret_survey_reply
from agent.engine import LLM
from app.automation_schemas import FollowupIn, SurveyReplyIn
from app.config import Settings, get_settings
from app.deps import get_memory_llm, resolve_llm
from app.errors import ApiError, ai_not_configured, ok

router = APIRouter()


def _llm(settings: Settings, payload_llm: Any, env_llm: LLM | None) -> LLM | None:
    """Modelo barato (el de memoria): la cadena de la petición gana; modo simulado = None."""
    if not settings.ai_configured and payload_llm is None:
        raise ai_not_configured()
    if settings.ai_fake_mode:
        return None
    llm = resolve_llm(payload_llm, env_llm, memory=True)
    if llm is None:
        raise ai_not_configured()
    return llm


@router.post("/automations/followup")
async def followup(
    payload: FollowupIn,
    settings: Annotated[Settings, Depends(get_settings)],
    env_llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    llm = _llm(settings, payload.llm, env_llm)
    try:
        out = await draft_followup(payload, settings=settings, llm=llm)
    except RuntimeError as exc:
        raise ApiError(502, "AI_UPSTREAM_ERROR", str(exc)) from exc
    return ok(out.model_dump())


@router.post("/automations/survey-reply")
async def survey_reply(
    payload: SurveyReplyIn,
    settings: Annotated[Settings, Depends(get_settings)],
    env_llm: Annotated[LLM | None, Depends(get_memory_llm)],
) -> dict[str, Any]:
    llm = _llm(settings, payload.llm, env_llm)
    try:
        out = await interpret_survey_reply(payload, settings=settings, llm=llm)
    except RuntimeError as exc:
        raise ApiError(502, "AI_UPSTREAM_ERROR", str(exc)) from exc
    return ok(out.model_dump())
