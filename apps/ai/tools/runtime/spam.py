"""`marcar_spam` (mixin de ToolRuntime).

El asistente propone que lo pendiente es SPAM (promoción de servicios, estafa, phishing, cadena,
oferta de empleo, difusión masiva, bot de otra empresa, encuesta automática). La API DECIDE
(`/internal/bot/mark-spam`): si el cliente muestra interés inmobiliario, ya es cliente o el equipo
dijo «No es spam», responde 409 con la instrucción («no es spam, atiéndelo normal») y no marca
nada. Marcado: la API pausa la conversación del turno firmado (motivo `spam`, sin escalar) y el
turno termina sin enviar nada al cliente.
"""

from __future__ import annotations

from typing import Any

from tools.gateway import GatewayClient
from tools.state import RunState

# Categorías de contracts (`SPAM_CATEGORIES`), con alias en español por si el modelo las traduce.
SPAM_CATEGORIES = frozenset(
    {
        "promotion",
        "scam",
        "phishing",
        "chain",
        "job_offer",
        "broadcast",
        "company_bot",
        "survey",
        "other",
    }
)
CATEGORY_ALIASES = {
    "promocion": "promotion",
    "publicidad": "promotion",
    "estafa": "scam",
    "cadena": "chain",
    "empleo": "job_offer",
    "oferta_empleo": "job_offer",
    "difusion": "broadcast",
    "masivo": "broadcast",
    "bot_empresa": "company_bot",
    "encuesta": "survey",
    "otro": "other",
}
SPAM_DETAIL_MAX = 500
SPAM_MARKED_NOTE = (
    "Marcado como spam: el equipo lo verá en la Bandeja. NO le respondas nada en este turno (ni "
    "despedida ni aviso); termina aquí."
)
SPAM_NOT_ALLOWED = (
    "No es spam: atiéndelo normal, con una respuesta corta y amable que lo lleve a lo inmobiliario."
)


def _category(value: str) -> str | None:
    key = str(value or "").strip().lower().replace(" ", "_").replace("-", "_")
    key = CATEGORY_ALIASES.get(key, key)
    return key if key in SPAM_CATEGORIES else None


class SpamTools:
    """marcar_spam."""

    gw: GatewayClient
    state: RunState

    async def _tool_marcar_spam(self, categoria: str = "", detalle: str = "") -> dict[str, Any]:
        category = _category(categoria)
        if not category:
            return {
                "success": False,
                "error": f"categoria debe ser una de: {', '.join(sorted(SPAM_CATEGORIES))}",
            }
        detail = " ".join(str(detalle or "").split())[:SPAM_DETAIL_MAX]
        if len(detail) < 3:
            return {
                "success": False,
                "error": "Explica en detalle (para el equipo) por qué es spam",
            }
        if not getattr(self.gw, "has_turn", False):
            # Sin credencial del turno la API no sabe qué conversación marcar: se sigue atendiendo.
            return {"success": False, "error": SPAM_NOT_ALLOWED}
        result = await self.gw.mark_spam(
            {"tenant_id": self.state.tenant_id, "category": category, "detail": detail}
        )
        if not result.get("success"):
            # 409 = la API se negó (interés inmobiliario, cliente conocido…): trae la instrucción.
            if result.get("status_code") == 409 and result.get("error"):
                return {"success": False, "error": str(result["error"])[:300]}
            return {"success": False, "error": SPAM_NOT_ALLOWED}
        self.state.agent_paused = {"reason": "spam", "detail": detail}
        self.state.record_action("spam_marked")
        return {"success": True, "note": SPAM_MARKED_NOTE}
