"""Cliente HTTP del bot-gateway de la API TypeScript.

Todas las tools consultan/escriben datos solo por aquí: `{API_INTERNAL_URL}/internal/bot/<slug>`
con `Authorization: Bearer <API_SERVICE_KEY>` y `X-Tenant-Id: <uuid del tenant>`.

Reintentos: 3 con espera 0.5 / 1 / 2 s, solo ante error de red/timeout o respuesta 5xx.
A diferencia del `_edge` legado, un 4xx (p. ej. el 409 de `create-appointment` con
`available_slots`) conserva TODO el cuerpo de la respuesta.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any

import httpx

logger = logging.getLogger(__name__)

BACKOFF_SECONDS = (0.5, 1.0, 2.0)

SleepFn = Callable[[float], Awaitable[None]]


def normalize_response(status: int, body: Any) -> dict[str, Any]:
    """Convierte la respuesta HTTP en un dict con `success`, conservando el cuerpo completo.

    - `error` siempre queda como texto (si la API lo envía como objeto `{code, message}` se
      aplana a `error` + `error_code`).
    - Se añade `status_code` para que las tools distingan 409, 404, etc.
    """
    result: dict[str, Any] = dict(body) if isinstance(body, dict) else {"raw": body}
    err = result.get("error")
    if isinstance(err, dict):
        result["error_code"] = err.get("code")
        result["error"] = str(err.get("message", "error"))
        if err.get("details") is not None:
            result["error_details"] = err["details"]
    if status >= 400:
        result["success"] = False
        result.setdefault("error", f"HTTP {status}")
    else:
        result.setdefault("success", True)
    result["status_code"] = status
    return result


class GatewayClient:
    """Cliente asíncrono con reintentos. Una instancia por ejecución del agente."""

    def __init__(
        self,
        base_url: str,
        service_key: str,
        tenant_id: str,
        *,
        timeout: float = 15.0,
        retries: int = 3,
        sleep: SleepFn = asyncio.sleep,
        transport: httpx.AsyncBaseTransport | None = None,
        turn_token: str | None = None,
    ) -> None:
        self._base = base_url.rstrip("/") + "/internal/bot"
        self._retries = retries
        self._sleep = sleep
        headers = {
            "Authorization": f"Bearer {service_key}",
            "X-Tenant-Id": tenant_id,
            "Content-Type": "application/json",
        }
        # Credencial del turno (firmada por la API): la pasarela deriva de ella el lead y la
        # conversación; el modelo nunca la ve ni puede cambiarla.
        if turn_token:
            headers["X-Bot-Turn"] = turn_token
        self.has_turn = bool(turn_token)
        self._client = httpx.AsyncClient(timeout=timeout, transport=transport, headers=headers)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def call(
        self,
        slug: str,
        body: dict[str, Any] | None = None,
        *,
        method: str = "POST",
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        url = f"{self._base}/{slug}"
        last_error = "error desconocido"
        error_code = "NETWORK_ERROR"
        for attempt in range(self._retries + 1):
            try:
                resp = await self._client.request(method, url, json=body, params=params)
            except httpx.TimeoutException as exc:
                last_error, error_code = f"{slug} timeout ({type(exc).__name__})", "TIMEOUT"
            except httpx.TransportError as exc:
                last_error, error_code = f"{slug}: {type(exc).__name__}: {exc}", "NETWORK_ERROR"
            else:
                try:
                    payload: Any = resp.json()
                except ValueError:
                    payload = {"error": resp.text[:200]}
                if resp.status_code < 500:
                    return normalize_response(resp.status_code, payload)
                result = normalize_response(resp.status_code, payload)
                last_error = str(result.get("error", f"HTTP {resp.status_code}"))
                error_code = str(result.get("error_code") or f"HTTP_{resp.status_code}")
                if attempt >= self._retries:
                    return result
            if attempt < self._retries:
                delay = BACKOFF_SECONDS[min(attempt, len(BACKOFF_SECONDS) - 1)]
                logger.warning(
                    "gateway %s intento %d falló (%s); reintento en %ss",
                    slug,
                    attempt + 1,
                    last_error,
                    delay,
                )
                await self._sleep(delay)
        return {"success": False, "error": last_error, "error_code": error_code, "status_code": 0}

    # --- Helpers por endpoint (contratos en docs/api/ai-service.md) ---------------------

    async def search_properties(self, tenant_id: str, filters: dict[str, Any], limit: int):
        body: dict[str, Any] = {"tenant_id": tenant_id, "limit": limit}
        if filters:
            body["filters"] = filters
        return await self.call("search-properties", body)

    async def get_lead_context(self, tenant_id: str, phone: str, query: str | None = None):
        params: dict[str, Any] = {"tenant_id": tenant_id, "phone": phone}
        if query:
            params["query"] = query
        return await self.call("get-lead-context", method="GET", params=params)

    async def update_lead(self, body: dict[str, Any]):
        return await self.call("update-lead", body)

    async def log_property_views(self, body: dict[str, Any]):
        return await self.call("log-property-views", body)

    async def create_appointment(self, body: dict[str, Any]):
        return await self.call("create-appointment", body)

    async def get_owner_availability(self, tenant_id: str, property_id: str):
        """Legado (B.6): franjas semanales del propietario. La IA usa `get_free_slots`."""
        return await self.call(
            "get-owner-availability", {"tenant_id": tenant_id, "property_id": property_id}
        )

    async def get_free_slots(self, body: dict[str, Any]):
        """Cupos libres (propietario ∩ asesor − citas − bloqueos − festivos)."""
        return await self.call("get-free-slots", body)

    async def reschedule_appointment(self, body: dict[str, Any]):
        """Mueve la cita del lead del turno (la API valida el cupo y avisa)."""
        return await self.call("reschedule-appointment", body)

    async def confirm_attendance(self, body: dict[str, Any]):
        """Registra la respuesta SÍ/NO al recordatorio de 24 h."""
        return await self.call("confirm-attendance", body)

    async def create_escalation(self, body: dict[str, Any]):
        return await self.call("create-escalation", body)

    async def get_appointments(self, params: dict[str, Any]):
        return await self.call("get-appointments", method="GET", params=params)

    async def cancel_appointment(self, body: dict[str, Any]):
        return await self.call("cancel-appointment", body, method="PATCH")

    async def search_history(self, body: dict[str, Any]):
        """B.11: mensajes de ESTE lead (el alcance lo pone la API con `X-Bot-Turn`)."""
        return await self.call("search-history", body)

    async def get_property(self, body: dict[str, Any]):
        """Ficha de UNA propiedad activa (solo lectura, sin datos del propietario)."""
        return await self.call("get-property", body)

    async def get_tenant_info(self, tenant_id: str):
        """Datos públicos de la inmobiliaria (nombre, horario, contacto, catálogo)."""
        return await self.call("get-tenant-info", {"tenant_id": tenant_id})

    async def search_knowledge(self, body: dict[str, Any]):
        """Búsqueda híbrida en los documentos de Conocimiento (solo lectura)."""
        return await self.call("search-knowledge", body)

    async def pause_conversation(self, body: dict[str, Any]):
        """Pausa al asistente en la conversación del turno + nota interna para el equipo.
        Idempotente: si ya estaba en pausa la API responde `already_paused` (el reintento ante un
        5xx no duplica la nota)."""
        return await self.call("pause-conversation", body)

    async def mark_spam(self, body: dict[str, Any]):
        """Marca como spam la conversación del turno (la API valida: 409 si el cliente
        muestra interés inmobiliario, ya es cliente o el equipo dijo «No es spam»)."""
        return await self.call("mark-spam", body)

    async def notify_appointment(self, tenant_id: str, appointment_id: str):
        return await self.call(
            "notify-appointment", {"tenant_id": tenant_id, "appointment_id": appointment_id}
        )
