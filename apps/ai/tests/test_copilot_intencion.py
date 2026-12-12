"""Copiloto listo para mostrarse.

- flash-lite devolvía el NOMBRE de la consulta como intención (`"intent": "list_appointments"`)
  y el pedido terminaba en «No entendí bien el pedido».
- Referencias internas (P1, L1, A1…) en el texto que lee la persona.
"""

import json

import respx
from conftest import make_settings
from test_copilot import AUTH, CHAIN, DS_URL, chat, client, payload  # noqa: F401

from agent.copilot import COPILOT_SYSTEM
from agent.copilot_refs import humanize_refs, ref_names
from agent.copilot_validate import check_intent, parse_model_json
from app.config import get_settings
from app.copilot_schemas import CopilotRunIn
from app.main import app

CAPS = [
    {"name": "list_appointments", "mode": "query", "description": "Citas", "params": "{}"},
    {"name": "stats", "mode": "query", "description": "Estadísticas", "params": "{}"},
    {"name": "edit_property", "mode": "change", "description": "Editar", "params": "{}"},
]
DATA = {
    "capabilities": CAPS,
    "properties": [
        {"ref": "P1", "title": "Apartamento 204 Torre Arrayanes"},
        {"ref": "P2", "title": "Apartamento 406 Reserva del Molino"},
    ],
    "leads": [{"ref": "L1", "name": "Camila"}, {"ref": "L2", "name": "Jorge Pérez"}],
    "appointments": [{"ref": "A1", "when": "8/12/2026, 10:00 a. m.", "lead": "L1"}],
    "escalations": [{"ref": "E1", "ticket": "ESC-0007"}],
    "team": [{"ref": "U1", "name": "Laura Gómez"}],
}


def parsed(**kw) -> CopilotRunIn:
    return CopilotRunIn.model_validate(payload(**{**DATA, **kw}))


def test_nombre_de_consulta_como_intencion_se_vuelve_la_consulta():
    p = parsed(message={"text": "qué citas tenemos esta semana?"})
    for raw in (
        {"intent": "list_appointments", "period": "this_week"},
        {"intent": "list_appointments", "params": {"period": "this_week"}},
        {"intent": "list_appointments", "ops": [{"action": "list_appointments", "params": {}}]},
    ):
        out, why = check_intent(parse_model_json(json.dumps(raw)), p)
        assert why is None and out is not None, raw
        assert out.intent == "query" and out.ops[0].action == "list_appointments"
    out, _ = check_intent({"intent": "list_appointments", "period": "this_week"}, p)
    assert out is not None and out.ops[0].params == {"period": "this_week"}


def test_la_intencion_normalizada_descarta_el_texto_inventado_del_modelo():
    raw = {"intent": "list_appointments", "text": "No hay citas del domingo", "date": "2026-12-06"}
    out, why = check_intent(raw, parsed())
    assert why is None and out is not None and out.text is None


def test_alias_y_cambios_por_su_nombre_siguen_las_reglas():
    out, _ = check_intent(
        {"intent": "consulta", "ops": [{"action": "stats", "params": {}}]}, parsed()
    )
    assert out is not None and out.intent == "query"
    edit = {"intent": "edit_property", "property": "P1", "changes": {"bedrooms": 3}}
    out, _ = check_intent(edit, parsed(editable_fields=[{"key": "bedrooms", "label": "Hab."}]))
    assert out is not None and out.intent == "actions"
    assert out.ops[0].params == {"property": "P1", "changes": {"bedrooms": 3}}


def test_una_accion_no_permitida_como_intencion_sigue_siendo_invalida():
    out, why = check_intent({"intent": "delete_property", "property": "P1"}, parsed())
    assert out is None and why is not None and why.code == "unknown_intent"
    # «Solo consultar»: sin la acción en su lista, el nombre de la acción no la habilita.
    solo = parsed(capabilities=CAPS[:2], member={"name": "Ana", "can_edit": False})
    out, why = check_intent({"intent": "edit_property", "property": "P1"}, solo)
    assert out is None and why is not None and why.code == "unknown_intent"


def test_referencias_internas_salen_como_nombres():
    names = ref_names(parsed())
    cases = {
        "hay dos de 3 habitaciones (P1, P2), ¿cuál?": (
            "hay dos de 3 habitaciones (Apartamento 204 Torre Arrayanes, "
            "Apartamento 406 Reserva del Molino), ¿cuál?"
        ),
        "Camila (L1) está interesada y Jorge Pérez (L2) negociando": (
            "Camila está interesada y Jorge Pérez negociando"
        ),
        "¿Te refieres al P1 o al P2?": (
            "¿Te refieres al Apartamento 204 Torre Arrayanes o al Apartamento 406 Reserva del Molino?"
        ),
        "A1 la lleva U1; abierta E1": (
            "la cita de Camila (8/12/2026, 10:00 a. m.) la lleva Laura Gómez; abierta la escalación"
            " ESC-0007"
        ),
        # Salidas reales de flash-lite en pruebas:
        "Claro, voy a actualizar el precio del apartamento 406 (P2) a 435.000.000.": (
            "Claro, voy a actualizar el precio del apartamento 406 a 435.000.000."
        ),
        "¿Te refieres al apartamento P1 (Torre Arrayanes) o al P2 (Reserva del Molino)?": (
            "¿Te refieres al apartamento 204 Torre Arrayanes o al Apartamento 406 Reserva del"
            " Molino?"
        ),
    }
    for raw, want in cases.items():
        assert humanize_refs(raw, names) == want


def test_no_toca_urls_ni_referencias_desconocidas():
    names = ref_names(parsed())
    url = "https://app.test/p/horizonte/propiedades/P1-x"
    assert humanize_refs(f"Ficha: {url}", names) == f"Ficha: {url}"
    assert humanize_refs("la torre P9 y el HOR-204", names) == "la torre P9 y el HOR-204"


def test_el_prompt_pide_periodos_consultas_nuevas_y_nombres():
    assert "period" in COPILOT_SYSTEM and "list_leads" in COPILOT_SYSTEM
    assert "la consulta stats" in COPILOT_SYSTEM
    assert "NUNCA las escribas" in COPILOT_SYSTEM
    assert "di dos cosas que SÍ haces" in COPILOT_SYSTEM


@respx.mock
def test_turno_real_humaniza_el_texto_del_modelo(client):  # noqa: F811
    app.dependency_overrides[get_settings] = lambda: make_settings(google_api_key=None)
    answer = {"intent": "answer", "text": "¿Cuál de los dos? (P1, P2)"}
    respx.post(DS_URL).mock(return_value=chat(json.dumps(answer)))
    body = payload(**DATA, llm=CHAIN, message={"text": "cámbiale el precio al de 3 hab"})
    data = client.post("/copilot/run", json=body, headers=AUTH).json()["data"]
    assert data["intent"] == "answer"
    assert "P1" not in data["text"] and "Apartamento 204 Torre Arrayanes" in data["text"]
