"""SEC-33: STRICT_SECRETS (apagado por defecto) impide arrancar con secretos triviales."""

import secrets

import pytest
from conftest import TOKEN
from pydantic import ValidationError

from app.config import Settings


def test_apagado_por_defecto_acepta_el_token_de_pruebas() -> None:
    s = Settings(_env_file=None, ai_internal_token=TOKEN)
    assert s.strict_secrets is False


@pytest.mark.parametrize("token", ["x" * 40, TOKEN, "ab" * 20])
def test_estricto_rechaza_tokens_debiles(token: str) -> None:
    with pytest.raises(ValidationError, match="AI_INTERNAL_TOKEN: secreto débil"):
        Settings(_env_file=None, ai_internal_token=token, strict_secrets=True)


def test_estricto_rechaza_token_igual_a_la_clave_de_servicio() -> None:
    token = secrets.token_hex(32)
    with pytest.raises(ValidationError, match="no pueden tener el mismo valor"):
        Settings(
            _env_file=None, ai_internal_token=token, api_service_key=token, strict_secrets=True
        )


def test_estricto_acepta_tokens_fuertes_y_distintos() -> None:
    s = Settings(
        _env_file=None,
        ai_internal_token=secrets.token_hex(32),
        api_service_key=secrets.token_hex(32),
        strict_secrets=True,
    )
    assert s.strict_secrets is True
