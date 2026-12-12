"""SEC-42: los logs del filtro no llevan texto de la respuesta y el token exige longitud mínima."""

import logging

import pytest
from pydantic import ValidationError

from agent.filters import sanitize_response
from app.config import Settings

SECRETO = "Juan Pérez +573001112233 vive en la calle 10 # 20-30"


def test_el_filtro_de_codigo_no_registra_el_texto(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)
    out = sanitize_response(f"```python\nbuscar_propiedades()\n```\n{SECRETO}")
    assert SECRETO in out
    # Antes: logger.info/warning y debug_history llevaban hasta 120 caracteres de la respuesta.
    assert caplog.records, "el filtro debe seguir dejando rastro (sin contenido)"
    for rec in caplog.records:
        msg = rec.getMessage()
        assert "Juan" not in msg and "573001112233" not in msg and "buscar_propiedades" not in msg


@pytest.mark.parametrize("token", ["", "corto", "x" * 15])
def test_token_interno_corto_no_arranca(token: str) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, ai_internal_token=token)


def test_token_interno_de_16_vale() -> None:
    assert Settings(_env_file=None, ai_internal_token="x" * 16).ai_internal_token == "x" * 16
