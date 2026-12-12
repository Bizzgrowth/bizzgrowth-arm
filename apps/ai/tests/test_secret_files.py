"""Secretos desde archivos (`NOMBRE_FILE`), docs/seguridad/SECRETOS.md."""

from pathlib import Path

import pytest

from app.config import Settings

TOKEN_ARCHIVO = "t" * 40


def _limpiar(monkeypatch: pytest.MonkeyPatch) -> None:
    for var in ("AI_INTERNAL_TOKEN", "AI_INTERNAL_TOKEN_FILE", "GOOGLE_API_KEY_FILE"):
        monkeypatch.delenv(var, raising=False)


def test_con_file_lee_el_archivo_sin_salto_final(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _limpiar(monkeypatch)
    ruta = tmp_path / "token"
    ruta.write_text(TOKEN_ARCHIVO + "\n")
    monkeypatch.setenv("AI_INTERNAL_TOKEN_FILE", str(ruta))
    assert Settings().ai_internal_token == TOKEN_ARCHIVO


def test_con_los_dos_gana_el_archivo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)
    ruta = tmp_path / "token"
    ruta.write_text(TOKEN_ARCHIVO)
    monkeypatch.setenv("AI_INTERNAL_TOKEN", "otro-valor-de-entorno-0123456789")
    monkeypatch.setenv("AI_INTERNAL_TOKEN_FILE", str(ruta))
    assert Settings().ai_internal_token == TOKEN_ARCHIVO


def test_sin_file_usa_la_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)
    monkeypatch.setenv("AI_INTERNAL_TOKEN", "valor-de-entorno-0123456789")
    assert Settings().ai_internal_token == "valor-de-entorno-0123456789"  # noqa: S105


def test_archivo_inexistente_falla_sin_mostrar_valores(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _limpiar(monkeypatch)
    faltante = tmp_path / "no-existe"
    monkeypatch.setenv("AI_INTERNAL_TOKEN", "valor-de-entorno-0123456789")
    monkeypatch.setenv("AI_INTERNAL_TOKEN_FILE", str(faltante))
    with pytest.raises(ValueError) as err:
        Settings()
    assert "AI_INTERNAL_TOKEN_FILE" in str(err.value)
    assert str(faltante) in str(err.value)
    assert "valor-de-entorno" not in str(err.value)


def test_opcional_desde_archivo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _limpiar(monkeypatch)
    monkeypatch.setenv("AI_INTERNAL_TOKEN", "valor-de-entorno-0123456789")
    ruta = tmp_path / "google"
    ruta.write_text("clave-google\n")
    monkeypatch.setenv("GOOGLE_API_KEY_FILE", str(ruta))
    assert Settings().google_api_key == "clave-google"
