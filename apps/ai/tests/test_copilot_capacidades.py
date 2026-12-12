"""El copiloto responde con honestidad sobre sus capacidades según el ESTADO REAL.

La API manda `features` (imágenes con IA, llamadas de voz, nivel) para ESA persona; el prompt las
incluye y exige no prometer lo que figura como apagado o sin permiso.
"""

from test_copilot import payload

from agent.copilot import COPILOT_SYSTEM, build_input
from app.copilot_schemas import CopilotRunIn

APAGADO = (
    "Imágenes con IA (crear y editar fotos, analizar imágenes): APAGADO en la inmobiliaria. "
    "NO digas que puedes crear, editar ni analizar imágenes."
)
SIN_PERMISO = "Imágenes con IA: encendido en la inmobiliaria, pero esta persona NO tiene el permiso"
TODO = "Imágenes con IA: DISPONIBLE (crear, editar y analizar imágenes). Cupo restante hoy: 12 imagen(es)."


def _input(features: list[str]) -> str:
    return build_input(CopilotRunIn.model_validate(payload(features=features)))


def test_el_prompt_exige_honestidad_sobre_capacidades():
    assert "HONESTIDAD SOBRE TUS CAPACIDADES" in COPILOT_SYSTEM
    assert "Estado REAL de tus funciones" in COPILOT_SYSTEM
    assert "quién lo activa" in COPILOT_SYSTEM


def test_imagenes_apagadas_llegan_al_modelo():
    text = _input([APAGADO])
    assert "Estado REAL de tus funciones para esta persona:" in text
    assert "APAGADO en la inmobiliaria" in text


def test_sin_permiso_llega_al_modelo():
    assert "NO tiene el permiso" in _input([SIN_PERMISO])


def test_todo_encendido_con_cupo():
    text = _input([TODO, "Llamadas de voz: encendidas en la inmobiliaria"])
    assert "DISPONIBLE" in text and "Cupo restante hoy: 12" in text
    assert "APAGADO" not in text


def test_sin_estado_no_agrega_seccion():
    assert "Estado REAL" not in _input([])
