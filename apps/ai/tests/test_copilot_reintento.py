"""Respuesta inválida del copiloto → motivo + UN reintento con retroalimentación.

Primera prueba real (2026-12-05): «unicamente en ese cambiala a 3 habitaciones y luego dame el
enlace para validar» salió `ai_invalid` una vez y válido al repetirlo.
"""

import json

import httpx
import respx
from conftest import make_settings
from test_copilot import AUTH, CHAIN, DS_URL, chat, client, payload  # noqa: F401

from agent.copilot import COPILOT_SYSTEM
from agent.copilot_validate import check_intent, parse_model_json, retry_feedback
from app.config import get_settings
from app.copilot_schemas import CopilotRunIn
from app.main import app

PEDIDO = "unicamente en ese cambiala a 3 habitaciones y luego dame el enlace para validar"
EDIT = {"action": "edit_property", "params": {"property": "P1", "changes": {"bedrooms": 3}}}
VALID = {"intent": "actions", "ops": [EDIT]}


def run_in() -> dict:
    return payload(
        llm=CHAIN,
        message={"text": PEDIDO},
        properties=[
            {"ref": "P1", "title": "Apto 101", "url": "https://app.test/p/horizonte/propiedades/1"}
        ],
    )


def parsed() -> CopilotRunIn:
    return CopilotRunIn.model_validate(run_in())


def test_dos_intenciones_seguidas_o_en_lista_se_juntan_en_una():
    link = {"intent": "answer", "text": "Aquí está: https://app.test/p/horizonte/propiedades/1"}
    for raw in (
        json.dumps(VALID) + "\n" + json.dumps(link),
        json.dumps([VALID, link]),
        "```json\n" + json.dumps([link, VALID]) + "\n```",
    ):
        out, why = check_intent(parse_model_json(raw), parsed())
        assert why is None and out is not None
        assert out.intent == "actions" and out.ops[0].params["changes"] == {"bedrooms": 3}


def test_motivos_de_invalidez_son_codigos_sin_el_texto_del_usuario():
    p = parsed()
    cases = {
        "no es json": "bad_json",
        '{"intent": "borrar"}': "unknown_intent",
        '{"intent": "answer"}': "missing_text",
        '{"intent": "actions", "ops": []}': "no_ops",
        '{"intent": "actions", "ops": [{"action": "get_link"}]}': "action_not_allowed",
        json.dumps({"intent": "actions", "ops": [{**EDIT, "params": {"property": "101"}}]}): (
            "unknown_ref"
        ),
        json.dumps(
            {
                "intent": "actions",
                "ops": [{"action": "edit_property", "params": {"property": "P1"}}],
            }
        ): "missing_changes",
    }
    for raw, code in cases.items():
        out, why = check_intent(parse_model_json(raw), p)
        assert out is None and why is not None and why.code == code, raw
        assert PEDIDO not in retry_feedback(why)


def test_cambio_mezclado_con_algo_que_no_puede_hace_el_cambio_y_cuenta_lo_omitido():
    raw = json.dumps({"intent": "actions", "ops": [EDIT, {"action": "get_link", "params": {}}]})
    out, why = check_intent(parse_model_json(raw), parsed())
    assert why is None and out is not None
    assert [o.action for o in out.ops] == ["edit_property"] and out.skipped_ops == 1


def test_el_prompt_pide_un_solo_objeto_y_prohibe_inventar_urls():
    assert "UN objeto JSON (nunca una lista" in COPILOT_SYSTEM
    assert "Nunca inventes, armes ni acortes una URL" in COPILOT_SYSTEM
    assert "nunca lo puedes modificar ni borrar" in COPILOT_SYSTEM


@respx.mock
def test_primero_invalido_luego_valido_se_aplica_el_reintento(client):  # noqa: F811
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    bad = {"intent": "actions", "ops": [{**EDIT, "params": {"property": "101", "changes": {}}}]}
    route = respx.post(DS_URL).mock(side_effect=[chat(json.dumps(bad)), chat(json.dumps(VALID))])
    data = client.post("/copilot/run", json=run_in(), headers=AUTH).json()["data"]
    assert route.call_count == 2
    assert data["intent"] == "actions" and data["fallback"] is False and data["retries"] == 1
    assert data["ops"][0]["params"]["changes"] == {"bedrooms": 3}
    second = json.loads(route.calls[1].request.content)
    msgs = second["messages"]
    assert msgs[-2]["role"] == "assistant" and "101" in msgs[-2]["content"]
    assert msgs[-1]["role"] == "user" and "no fue válida porque" in msgs[-1]["content"]
    # Auditoría 2: la retroalimentación es el texto fijo del motivo, nunca lo que escribió el modelo.
    assert "referencia que no existe" in msgs[-1]["content"]
    assert "«101»" not in msgs[-1]["content"]


@respx.mock
def test_si_el_reintento_tambien_falla_devuelve_el_motivo(client):  # noqa: F811
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    route = respx.post(DS_URL).mock(return_value=chat('{"intent": "borrar"}'))
    data = client.post("/copilot/run", json=run_in(), headers=AUTH).json()["data"]
    assert route.call_count == 2
    assert data["fallback"] is True and data["error"] == "invalid"
    assert data["invalid_reason"] == "unknown_intent" and data["retries"] == 1


@respx.mock
def test_proveedor_caido_no_reintenta_y_es_no_disponible(client):  # noqa: F811
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    route = respx.post(DS_URL).mock(return_value=httpx.Response(503, json={"error": {}}))
    data = client.post("/copilot/run", json=run_in(), headers=AUTH).json()["data"]
    assert data["error"] == "unavailable" and data["invalid_reason"] is None
    assert data["retries"] == 0 and route.call_count >= 1
