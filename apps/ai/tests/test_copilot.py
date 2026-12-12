"""`/copilot/run` — intención JSON validada (acciones permitidas, referencias, campos)."""

import json

import httpx
import pytest
import respx
from conftest import TENANT_ID, TOKEN, make_settings
from fastapi.testclient import TestClient

from agent.copilot import build_input, validate_intent
from agent.providers.openai_compat import DEEPSEEK_BASE_URL
from agent.providers.pool import clear_pool
from app.config import get_settings
from app.copilot_schemas import CopilotRunIn
from app.main import app

AUTH = {"X-Internal-Token": TOKEN}
DS_URL = f"{DEEPSEEK_BASE_URL}/chat/completions"
CHAIN = {"chain": [{"provider": "deepseek", "model": "deepseek-flash", "api_key": "sk-ds"}]}


def payload(**kw) -> dict:
    base = {
        "tenant": {"id": TENANT_ID, "name": "Horizonte"},
        "now": "2026-12-04T10:00:00-05:00",
        "member": {"name": "Laura Gómez", "can_edit": True},
        "message": {"text": "ajústame las habitaciones del 101 a 2"},
        "capabilities": [
            {"name": "edit_property", "description": "Editar datos", "params": "property, changes"},
            {"name": "resume_and_reply", "description": "Encender IA", "params": "lead, text"},
        ],
        "editable_fields": [{"key": "bedrooms", "label": "Habitaciones"}],
        "properties": [{"ref": "P1", "title": "Apto 101"}],
        "leads": [{"ref": "L1", "name": "Andrés"}],
    }
    base.update(kw)
    return base


def parsed(**kw) -> CopilotRunIn:
    return CopilotRunIn.model_validate(payload(**kw))


@pytest.fixture
def client():
    app.dependency_overrides.clear()
    clear_pool()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()
    clear_pool()


def chat(text: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"role": "assistant", "content": text}}],
            "usage": {"prompt_tokens": 20, "completion_tokens": 8},
        },
    )


def test_accion_valida_pasa_con_sus_campos():
    out = validate_intent(
        {
            "intent": "actions",
            "ops": [
                {
                    "action": "edit_property",
                    "params": {"property": "P1", "changes": {"bedrooms": 2}},
                }
            ],
        },
        parsed(),
    )
    assert out and out.intent == "actions"
    assert out.ops[0].action == "edit_property" and out.ops[0].params["changes"] == {"bedrooms": 2}


def test_campo_no_editable_se_rechaza_y_queda_anotado():
    out = validate_intent(
        {
            "intent": "actions",
            "ops": [
                {"action": "edit_property", "params": {"property": "P1", "changes": {"images": []}}}
            ],
        },
        parsed(),
    )
    assert out and out.intent == "platform_only" and out.rejected_fields == ["images"]


def test_accion_no_permitida_o_referencia_inventada_no_pasa():
    p = parsed()
    assert validate_intent({"intent": "actions", "ops": [{"action": "delete_all"}]}, p) is None
    assert (
        validate_intent(
            {
                "intent": "actions",
                "ops": [{"action": "resume_and_reply", "params": {"lead": "L9", "text": "hola"}}],
            },
            p,
        )
        is None
    )


def test_intencion_desconocida_o_sin_texto_no_pasa():
    p = parsed()
    assert validate_intent({"intent": "borrar"}, p) is None
    assert validate_intent({"intent": "answer"}, p) is None
    assert validate_intent({"intent": "show_property", "property": "P7"}, p) is None
    assert validate_intent({"intent": "answer", "text": "Tiene 3 habitaciones."}, p).text


def test_el_contexto_lleva_capacidades_y_marca_solo_consulta():
    text = build_input(parsed(member={"name": "Ana", "can_edit": False}, capabilities=[]))
    assert "solo puede CONSULTAR" in text and "Acciones permitidas:\n(ninguna" in text
    assert "edit_property" in build_input(parsed())


@respx.mock
def test_ruta_con_la_cadena_devuelve_la_intencion(client):
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    body = {
        "intent": "actions",
        "ops": [
            {"action": "edit_property", "params": {"property": "P1", "changes": {"bedrooms": 2}}}
        ],
    }
    respx.post(DS_URL).mock(return_value=chat(json.dumps(body)))
    res = client.post("/copilot/run", json=payload(llm=CHAIN), headers=AUTH)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["intent"] == "actions" and data["fallback"] is False
    assert data["usage"]["provider"] == "deepseek"


@respx.mock
def test_ruta_con_respuesta_invalida_devuelve_fallback_sin_intencion(client):
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    respx.post(DS_URL).mock(return_value=chat("no es json"))
    data = client.post("/copilot/run", json=payload(llm=CHAIN), headers=AUTH).json()["data"]
    assert data["intent"] is None and data["fallback"] is True and data["error"] == "invalid"


@respx.mock
def test_borrador_de_respuesta_al_cliente(client):
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    respx.post(DS_URL).mock(
        return_value=chat('{"intent": "answer", "text": "¡Hola Andrés! Sí hay visita el jueves."}')
    )
    body = payload(
        llm=CHAIN,
        mode="draft_reply",
        draft={"lead": "L1", "messages": [{"role": "user", "text": "¿hay visita el jueves?"}]},
    )
    data = client.post("/copilot/run", json=body, headers=AUTH).json()["data"]
    assert data["intent"] == "answer" and "jueves" in data["text"]


def test_sin_token_interno_no_entra(client):
    assert client.post("/copilot/run", json=payload()).status_code in (401, 403)


@respx.mock
def test_ruta_con_proveedor_caido_devuelve_no_disponible(client):
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    respx.post(DS_URL).mock(return_value=httpx.Response(503, json={"error": {"message": "x"}}))
    data = client.post("/copilot/run", json=payload(llm=CHAIN), headers=AUTH).json()["data"]
    assert data["fallback"] is True and data["error"] == "unavailable"
