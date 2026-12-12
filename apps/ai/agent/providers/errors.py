"""Errores de los proveedores de modelo: un solo vocabulario para todos.

Códigos cortos (los ve la API en `usage.attempts[].error`):

- `auth`: clave inválida, revocada o sin permiso (401/403).
- `rate_limit`: límite de uso, cuota o saldo agotado (429, 402 de DeepSeek, 400 de «saldo»).
- `server`: el proveedor falló o está saturado (5xx, 529).
- `timeout`: la llamada superó su plazo (408 o plazo propio).
- `connection`: no se pudo conectar (DNS, TLS, conexión cortada).
- `bad_request`: la petición no le gustó al proveedor (400/404/422…): es un BUG nuestro o un
  modelo mal escrito en la configuración; se registra como error con el detalle.

Ninguna clave sale en mensajes ni registros: `scrub` tacha la clave conocida y cualquier cosa con
forma de clave antes de guardar el detalle.
"""

from __future__ import annotations

import re

import httpx

AUTH = "auth"
RATE_LIMIT = "rate_limit"
SERVER = "server"
TIMEOUT = "timeout"
CONNECTION = "connection"
BAD_REQUEST = "bad_request"

# Códigos con los que el proveedor «no está disponible» (no es culpa de la petición).
UNAVAILABLE = frozenset({AUTH, RATE_LIMIT, SERVER, TIMEOUT, CONNECTION})

# 400 que en realidad es saldo/cuota (Anthropic devuelve 400 con «credit balance» o «spend limit»)
# o clave inválida (Gemini devuelve 400 «API key not valid»).
_QUOTA_RE = re.compile(
    r"credit balance|spend limit|billing|insufficient (balance|quota)|quota", re.IGNORECASE
)
_KEY_RE = re.compile(r"api[ _-]?key not valid|invalid api[ _-]?key", re.IGNORECASE)
# Formas de clave conocidas (OpenAI/DeepSeek `sk-…`, Anthropic `sk-ant-…`, Google `AIza…`).
_SECRET_RE = re.compile(r"(sk-[A-Za-z0-9_\-]{6,}|AIza[0-9A-Za-z_\-]{10,}|Bearer\s+\S+)")
DETAIL_MAX = 300


class ProviderError(Exception):
    """El proveedor respondió con error. `code` = estado HTTP (lo lee `is_gemini_api_error`)."""

    def __init__(self, code: int | None, message: str, *, kind: str | None = None) -> None:
        super().__init__(f"{code}: {message}" if code else message)
        self.code = code
        self.kind = kind or (kind_for_status(code, message) if code else SERVER)


def kind_for_status(status: int, message: str = "") -> str:
    if status in (401, 403):
        return AUTH
    if status in (402, 429):
        return RATE_LIMIT
    if status == 408:
        return TIMEOUT
    if status >= 500:
        return SERVER
    if status == 400 and _QUOTA_RE.search(message):
        return RATE_LIMIT
    if status == 400 and _KEY_RE.search(message):
        return AUTH
    return BAD_REQUEST


def classify(exc: BaseException) -> str:
    """Código corto de cualquier excepción de un proveedor (propia, httpx o google-genai)."""
    if isinstance(exc, ProviderError):
        return exc.kind
    if isinstance(exc, (TimeoutError, httpx.TimeoutException)):
        return TIMEOUT
    if isinstance(exc, (httpx.NetworkError, httpx.RemoteProtocolError, ConnectionError)):
        return CONNECTION
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(code, int) and code >= 400:
        return kind_for_status(code, str(exc))
    name = type(exc).__name__.lower()
    if "timeout" in name:
        return TIMEOUT
    if "connect" in name:
        return CONNECTION
    return BAD_REQUEST


def scrub(text: str, *secrets: str) -> str:
    """Detalle apto para registros: sin las claves dadas ni nada con forma de clave."""
    out = text or ""
    for secret in secrets:
        if secret and len(secret) >= 4:
            out = out.replace(secret, "***")
    out = _SECRET_RE.sub("***", out)
    return out[:DETAIL_MAX]


def error_detail(res: httpx.Response) -> str:
    """Mensaje de error del cuerpo (`{"error": {"message"}}` en OpenAI, DeepSeek y Anthropic)."""
    try:
        data = res.json()
    except ValueError:
        return res.text[:DETAIL_MAX]
    err = data.get("error") if isinstance(data, dict) else None
    if isinstance(err, dict) and err.get("message"):
        return str(err["message"])[:DETAIL_MAX]
    return res.text[:DETAIL_MAX]


def error_param(res: httpx.Response) -> str | None:
    """Parámetro rechazado (`error.param` de OpenAI), si el proveedor lo dice."""
    try:
        err = (res.json() or {}).get("error") or {}
    except (ValueError, AttributeError):
        return None
    param = err.get("param") if isinstance(err, dict) else None
    return param if isinstance(param, str) and param else None
