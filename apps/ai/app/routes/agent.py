"""POST /agent/run — ejecuta un turno del agente con todo el contexto en la petición."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from agent.engine import LLM, run_agent
from agent.fake import run_fake_agent
from app.config import Settings, get_settings
from app.deps import GatewayFactory, get_gateway_factory, get_llm, resolve_llm
from app.errors import ai_not_configured, gateway_not_configured, ok
from app.schemas import AgentRunIn

router = APIRouter()


@router.post("/agent/run")
async def agent_run(
    payload: AgentRunIn,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLM | None, Depends(get_llm)],
    gateway_factory: Annotated[GatewayFactory | None, Depends(get_gateway_factory)],
) -> dict[str, Any]:
    # Con cadena propia (`llm`) no hacen falta claves en el entorno.
    if not settings.ai_configured and payload.llm is None:
        raise ai_not_configured()

    if settings.ai_fake_mode:
        gateway = (
            gateway_factory(payload.tenant.id, payload.turn_token) if gateway_factory else None
        )
        try:
            out = await run_fake_agent(payload, settings=settings, gateway=gateway)
        finally:
            if gateway:
                await gateway.aclose()
        return ok(out.model_dump())

    if gateway_factory is None:
        raise gateway_not_configured()
    llm = resolve_llm(payload.llm, llm)
    if llm is None:  # defensivo: ai_configured ya lo cubre
        raise ai_not_configured()
    gateway = gateway_factory(payload.tenant.id, payload.turn_token)
    try:
        out = await run_agent(payload, settings=settings, llm=llm, gateway=gateway)
    finally:
        await gateway.aclose()
    return ok(out.model_dump())
