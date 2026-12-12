"""Errores de dominio y envoltorio de respuesta `{success, data|error}`."""

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details


def error_body(code: str, message: str, details: Any = None) -> dict[str, Any]:
    err: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        err["details"] = details
    return {"success": False, "error": err}


def ai_not_configured() -> ApiError:
    return ApiError(
        503,
        "AI_NOT_CONFIGURED",
        "La IA no está configurada: falta la clave del proveedor (GOOGLE_API_KEY para fotos, "
        "audios y tablero; AI_PROVIDER + su clave o `llm` en la petición para el agente y la "
        "memoria). Defina la clave o AI_FAKE_MODE=true.",
    )


def gateway_not_configured() -> ApiError:
    return ApiError(
        503,
        "GATEWAY_NOT_CONFIGURED",
        "Falta API_INTERNAL_URL o API_SERVICE_KEY: el agente no puede consultar datos.",
    )


def ok(data: Any) -> dict[str, Any]:
    return {"success": True, "data": data}


def install_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(error_body(exc.code, exc.message, exc.details), status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = [
            {"path": ".".join(str(p) for p in e["loc"]), "message": e["msg"]} for e in exc.errors()
        ]
        return JSONResponse(
            error_body("VALIDATION_ERROR", "Cuerpo de la petición inválido", details),
            status_code=422,
        )
