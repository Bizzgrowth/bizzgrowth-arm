"""Autenticación interna: la API llama al servicio con X-Internal-Token."""

import secrets
from typing import Annotated

from fastapi import Depends, Header

from app.config import Settings, get_settings
from app.errors import ApiError


def require_internal_token(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_token: Annotated[str | None, Header()] = None,
) -> None:
    """Dependencia para proteger rutas internas (`dependencies=[Depends(...)]`)."""
    if x_internal_token is None or not secrets.compare_digest(
        x_internal_token.encode(), settings.ai_internal_token.encode()
    ):
        raise ApiError(401, "UNAUTHORIZED", "Token interno inválido")
