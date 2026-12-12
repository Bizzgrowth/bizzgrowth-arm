"""Dependencias inyectables (sustituibles en pruebas con `app.dependency_overrides`)."""

from __future__ import annotations

from collections.abc import Callable
from functools import lru_cache
from typing import Annotated

from fastapi import Depends

from agent.bridge import BridgeLLM
from agent.engine import LLM, GeminiLLM
from agent.providers.pool import chain_from_env, chain_from_links
from agent.summarizer import SUMMARY_TIMEOUT_SECONDS
from app.config import Settings, get_settings
from app.constants import AI_BRIDGE_TIMEOUT_SECONDS, GATEWAY_RETRIES, GATEWAY_TIMEOUT_SECONDS
from app.schemas import LLMConfigIn
from dashboard.fake import FakeDashboard
from dashboard.service import DashboardService
from multimodal.fake import FakeUtility
from multimodal.utility import UtilityService
from tools.gateway import GatewayClient

# (tenant_id, turn_token) → cliente de la pasarela para UN turno.
GatewayFactory = Callable[..., GatewayClient]


@lru_cache(maxsize=4)
def _utility(api_key: str, model: str) -> UtilityService:
    return UtilityService(api_key, model)


@lru_cache(maxsize=4)
def _dashboard(api_key: str, model: str) -> DashboardService:
    return DashboardService(GeminiLLM(api_key), model)


def get_llm(settings: Annotated[Settings, Depends(get_settings)]) -> LLM | None:
    """Modelo del agente por entorno: AI_PROVIDER (+ AI_FALLBACK) como cadena de respaldo, nueva
    en cada petición (es pegajosa por turno); los clientes HTTP se reutilizan (`pool.py`)."""
    if settings.ai_fake_mode:
        return None
    if settings.bridge_enabled:
        # Solo desarrollo (Settings impide arrancar así fuera de ENV=development|test).
        return BridgeLLM(settings.ai_bridge_dir or "", AI_BRIDGE_TIMEOUT_SECONDS)
    return chain_from_env(settings.env_chain())


def get_memory_llm(settings: Annotated[Settings, Depends(get_settings)]) -> LLM | None:
    """Igual que `get_llm` para el resumen de memoria (MODEL_UTILITY con Gemini, más plazo)."""
    if settings.ai_fake_mode:
        return None
    if settings.bridge_enabled:
        return BridgeLLM(settings.ai_bridge_dir or "", AI_BRIDGE_TIMEOUT_SECONDS)
    return chain_from_env(settings.env_chain(memory=True), **MEMORY_CHAIN)


# Resumen: más plazo por eslabón que un turno de WhatsApp (salida JSON de hasta 2048 tokens).
MEMORY_CHAIN = {"link_timeout_seconds": 30.0, "turn_deadline_seconds": SUMMARY_TIMEOUT_SECONDS}


def resolve_llm(
    llm_config: LLMConfigIn | None, env_llm: LLM | None, *, memory: bool = False
) -> LLM | None:
    """La cadena de la petición (`llm`) gana sobre el entorno; sin ella, el modelo por entorno."""
    if llm_config is None:
        return env_llm
    return chain_from_links(llm_config.chain, **(MEMORY_CHAIN if memory else {}))


def get_utility(
    settings: Annotated[Settings, Depends(get_settings)],
) -> UtilityService | FakeUtility | None:
    if settings.ai_fake_mode:
        return FakeUtility()
    if settings.google_api_key:
        return _utility(settings.google_api_key, settings.model_utility)
    return None


def get_dashboard(
    settings: Annotated[Settings, Depends(get_settings)],
) -> DashboardService | FakeDashboard | None:
    if settings.ai_fake_mode:
        return FakeDashboard()
    if settings.google_api_key:
        return _dashboard(settings.google_api_key, settings.model_utility)
    return None


def get_gateway_factory(
    settings: Annotated[Settings, Depends(get_settings)],
) -> GatewayFactory | None:
    if not settings.gateway_configured:
        return None
    base, key = settings.api_internal_url or "", settings.api_service_key or ""

    def factory(tenant_id: str, turn_token: str | None = None) -> GatewayClient:
        return GatewayClient(
            base,
            key,
            tenant_id,
            timeout=GATEWAY_TIMEOUT_SECONDS,
            retries=GATEWAY_RETRIES,
            turn_token=turn_token,
        )

    return factory
