"""Robustez del turno: plazo total, plazo por llamada y lo que ve el modelo de las tools.

- `TurnClock`: plazo del turno (40 s) y de cada llamada (20 s, nunca más que lo que queda). Pasado
  el plazo no se ejecuta NINGUNA herramienta más (tampoco las que escriben) y el motor devuelve
  la contingencia: la API corta a los 50 s y no debe quedar una cita creada "a escondidas".
- `model_view`: barrera hacia el modelo. Los errores de herramientas llegan como mensajes
  genéricos (sin tipos de excepción, rutas, códigos HTTP ni detalles internos); los errores de
  negocio de la API (409 con franjas libres, propiedad no disponible…) se conservan.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable
from typing import Any

from agent.assistant.runtime import WRITE_TOOLS


class TurnDeadlineExceeded(Exception):
    """Se venció el plazo del turno: no se llama más al modelo ni a las herramientas."""


class TurnClock:
    def __init__(
        self,
        deadline_seconds: float | None,
        call_timeout_seconds: float | None,
        *,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._clock = clock
        self.started = clock()
        self.deadline = None if deadline_seconds is None else self.started + deadline_seconds
        self.call_timeout_seconds = call_timeout_seconds
        self.hit = False

    def remaining(self) -> float | None:
        return None if self.deadline is None else self.deadline - self._clock()

    def expired(self) -> bool:
        rem = self.remaining()
        return rem is not None and rem <= 0

    def check(self) -> None:
        if self.expired():
            self.hit = True
            raise TurnDeadlineExceeded

    def call_timeout(self) -> float | None:
        """Plazo de la próxima llamada al modelo: el por llamada, sin pasar lo que queda."""
        rem = self.remaining()
        if rem is None:
            return self.call_timeout_seconds
        if self.call_timeout_seconds is None:
            return rem
        return min(self.call_timeout_seconds, rem)

    def elapsed_ms(self) -> int:
        return int((self._clock() - self.started) * 1000)


# ------------------------------------------------------------------------ errores al modelo

GENERIC_TEMPORARY = (
    "No se pudo completar en este momento. No lo menciones como una falla: ofrece otra opción o "
    "que un asesor lo confirme."
)
GENERIC_ARGS = (
    "Los datos enviados a esta herramienta no son válidos; revísalos y vuelve a intentar."
)
GENERIC_NOT_FOUND = "No se encontró lo solicitado."
TOOL_NOT_ENABLED = "Esa herramienta no está disponible en esta conversación."
ESCALATION_KEEP_GOING = (
    "Escalación creada: un asesor continuará con este tema. Puedes seguir ayudando con lo demás, "
    "sin prometer lo que debe resolver el asesor."
)
# Claves de un error de negocio que el modelo SÍ necesita (franjas libres, alternativas…).
BUSINESS_KEYS = (
    "error_code",
    "available_slots",
    "requires_approval",
    "alternatives",
    "reason",
    "note",
    "deduplicated",
    # texto sugerido (disculpa + alternativas del 409 de cupo) y escalación por el tope.
    "message_for_client",
    "escalated",
)
# Lo que nunca llega al modelo (detalles de transporte).
INTERNAL_KEYS = frozenset({"status_code", "error_details", "raw", "stack", "trace", "exception"})
TECH_CODES = frozenset({"NETWORK_ERROR", "TIMEOUT", "INTERNAL_ERROR", "UPSTREAM_ERROR"})
_TECH_RE = re.compile(
    r"[A-Z][A-Za-z]+(Error|Exception)\b|Traceback|\bHTTP[ _]?\d{3}\b|https?://|/internal/|"
    r"\btimeout\b|\berrno\b|\bstatus\b|\b(None|null)\b|[{}\[\]<>]|\.py\b|line \d+",
    re.IGNORECASE,
)
_CODE_RE = re.compile(r"^[A-Z][A-Z0-9_]{2,40}$")


def _status(result: dict[str, Any]) -> int | None:
    status = result.get("status_code")
    return status if isinstance(status, int) else None


def _public_error(result: dict[str, Any]) -> str:
    error = str(result.get("error") or "").strip()
    status = _status(result)
    code = str(result.get("error_code") or "")
    if status is not None and (status == 0 or status >= 500):
        return GENERIC_TEMPORARY
    if code in TECH_CODES or code.startswith("HTTP_"):
        return GENERIC_TEMPORARY
    if error.lower().startswith("argumentos inválidos"):
        return GENERIC_ARGS
    if not error:
        return GENERIC_NOT_FOUND if status == 404 else GENERIC_TEMPORARY
    if _TECH_RE.search(error):
        return GENERIC_NOT_FOUND if status == 404 else GENERIC_TEMPORARY
    return error[:300]


def model_view(name: str, result: dict[str, Any], *, pause_bot: bool = True) -> dict[str, Any]:
    """Resultado de una herramienta tal como lo ve el modelo (ya pasó por `redact_for_model`)."""
    if not isinstance(result, dict):
        return {"success": False, "error": GENERIC_TEMPORARY}
    if result.get("success"):
        view = {k: v for k, v in result.items() if k not in INTERNAL_KEYS}
        if name == "crear_escalacion" and not pause_bot and "note" in view:
            view["note"] = ESCALATION_KEEP_GOING
        return view
    view: dict[str, Any] = {"success": False, "error": _public_error(result)}
    for key in BUSINESS_KEYS:
        if key in result and result[key] not in (None, ""):
            view[key] = result[key]
    code = view.get("error_code")
    if code is not None and (
        not isinstance(code, str) or not _CODE_RE.match(code) or code in TECH_CODES
    ):
        view.pop("error_code")
    if view["error"] == GENERIC_TEMPORARY:
        view.pop("error_code", None)
    return view


def is_write(name: str) -> bool:
    return name in WRITE_TOOLS
