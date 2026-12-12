"""Punto de entrada FastAPI del servicio de IA (interno, sin estado, sin base de datos)."""

import logging
import os
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI

from app import __version__
from app.config import Settings, get_settings
from app.constants import RETIRED_ENV_NAMES
from app.errors import install_handlers
from app.routes import agent as agent_routes
from app.routes import assist as assist_routes
from app.routes import automations as automations_routes
from app.routes import copilot as copilot_routes
from app.routes import dashboard as dashboard_routes
from app.routes import images as images_routes
from app.routes import memory as memory_routes
from app.routes import utility as utility_routes
from app.security import require_internal_token

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

# Sin /docs ni /openapi.json públicos: el servicio solo vive en la red interna.
app = FastAPI(
    title="Inmobiliaria Horizonte · servicio de IA",
    version=__version__,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
install_handlers(app)
# Valida la configuración al arrancar (fail-fast): p. ej. AI_PROVIDER=bridge fuera de desarrollo.
_startup_settings = get_settings()
# Variables de un `.env` viejo que ya no se leen (ahora son constantes: app/constants.py).
_retired = sorted(RETIRED_ENV_NAMES & set(os.environ))
if _retired:
    logging.getLogger("app").warning(
        "variables de entorno que ya no se usan (quitarlas del .env): %s", ", ".join(_retired)
    )

# Rutas internas: todas requieren X-Internal-Token.
internal = APIRouter(dependencies=[Depends(require_internal_token)])
internal.include_router(agent_routes.router)
internal.include_router(utility_routes.router)
internal.include_router(dashboard_routes.router)
internal.include_router(memory_routes.router)
internal.include_router(automations_routes.router)
internal.include_router(copilot_routes.router)
# imágenes con IA del copiloto (editar, crear y analizar).
internal.include_router(images_routes.router)
# respuesta sugerida para el asesor y resumen de notas de voz largas.
internal.include_router(assist_routes.router)


@app.get("/health")
def health(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, object]:
    """Salud pública (solo red Docker): informa qué proveedores hay configurados, sin secretos."""
    return {
        "success": True,
        "data": {
            "status": "ok",
            "service": "ai",
            "version": app.version,
            "ai_configured": settings.ai_configured,
            "fake_mode": settings.ai_fake_mode,
            "provider": "fake" if settings.ai_fake_mode else settings.ai_provider,
            "integrations": {
                "gemini": bool(settings.google_api_key),
                "openai": bool(settings.openai_api_key),
                "deepseek": bool(settings.deepseek_api_key),
                "anthropic": bool(settings.anthropic_api_key),
                "embeddings": settings.embedding_provider_resolved,
                "gateway": settings.gateway_configured,
            },
            "models": {"agent": settings.model_agent, "utility": settings.model_utility},
            # proveedores del agente con clave en el entorno y la cadena por entorno
            # (proveedor:modelo, sin claves). La API puede mandar su propia cadena en `llm`.
            "providers": settings.providers_available,
            "chain": [f"{p}:{m}" for p, m, _ in settings.env_chain()],
        },
    }


@internal.get("/internal/ping")
def ping() -> dict[str, object]:
    """Ruta de comprobación del token interno."""
    return {"success": True, "data": {"pong": True}}


app.include_router(internal)
