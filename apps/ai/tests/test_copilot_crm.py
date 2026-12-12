"""`/copilot/run` — consultas (sin SÍ) y acciones de citas, clientes y propietarios."""

import pytest
from conftest import TENANT_ID
from pydantic import ValidationError

from agent.copilot import COPILOT_SYSTEM, build_input, validate_intent
from app.copilot_schemas import CopilotRunIn


def parsed(**kw) -> CopilotRunIn:
    base = {
        "tenant": {"id": TENANT_ID, "name": "Horizonte"},
        "now": "2026-12-04T10:00:00-05:00",
        "member": {"name": "Laura Gómez", "can_edit": True},
        "message": {"text": "agéndale a Andrés el jueves a las 3"},
        "capabilities": [
            {"name": "list_appointments", "mode": "query", "description": "Citas"},
            {"name": "lead_details", "mode": "query", "description": "Ficha"},
            {"name": "create_appointment", "mode": "change", "description": "Agendar"},
            {"name": "cancel_appointment", "mode": "change", "description": "Cancelar"},
            {"name": "edit_owner", "mode": "change", "description": "Propietario"},
        ],
        "editable_fields": [{"key": "bedrooms", "label": "Habitaciones"}],
        "properties": [{"ref": "P1", "title": "Apto 101"}],
        "leads": [{"ref": "L1", "name": "Andrés", "status": "new", "advisor": "Ana"}],
        "appointments": [{"ref": "A1", "when": "10 dic 2026, 3:00 p. m.", "lead": "L1"}],
        "team": [{"ref": "U1", "name": "Ana"}],
        "owners": [{"ref": "O1", "name": "Carlos"}],
    }
    base.update(kw)
    return CopilotRunIn.model_validate(base)


def test_consulta_pasa_como_query_sin_propuesta():
    out = validate_intent(
        {
            "intent": "query",
            "ops": [{"action": "list_appointments", "params": {"date": "2026-12-10"}}],
        },
        parsed(),
    )
    assert out and out.intent == "query" and out.ops[0].params == {"date": "2026-12-10"}


def test_acciones_solo_de_consulta_quedan_como_query_y_con_un_cambio_como_actions():
    only_q = validate_intent(
        {"intent": "actions", "ops": [{"action": "lead_details", "params": {"lead": "L1"}}]},
        parsed(),
    )
    assert only_q and only_q.intent == "query"
    mixed = validate_intent(
        {
            "intent": "query",
            "ops": [
                {"action": "lead_details", "params": {"lead": "L1"}},
                {"action": "cancel_appointment", "params": {"appointment": "A1", "reason": "x"}},
            ],
        },
        parsed(),
    )
    assert mixed and mixed.intent == "actions" and len(mixed.ops) == 2


def test_referencia_de_cita_y_asesor_se_validan():
    ok = validate_intent(
        {
            "intent": "actions",
            "ops": [
                {
                    "action": "create_appointment",
                    "params": {
                        "lead": "L1",
                        "date": "2026-12-10",
                        "time": "15:00",
                        "advisor": "U1",
                    },
                }
            ],
        },
        parsed(),
    )
    assert ok and ok.ops[0].params["advisor"] == "U1"
    bad = {"action": "cancel_appointment", "params": {"appointment": "A9", "reason": "x"}}
    assert validate_intent({"intent": "actions", "ops": [bad]}, parsed()) is None
    bad_u = {"action": "create_appointment", "params": {"lead": "L1", "advisor": "U7"}}
    assert validate_intent({"intent": "actions", "ops": [bad_u]}, parsed()) is None


def test_referencias_nulas_se_ignoran_y_los_ids_crudos_se_descartan():
    out = validate_intent(
        {
            "intent": "actions",
            "ops": [
                {
                    "action": "cancel_appointment",
                    "params": {
                        "appointment": None,
                        "lead": "L1",
                        "appointment_id": "0b9e3c1e-0000-4000-8000-000000000001",
                        "lead_id": "x",
                        "id": "y",
                        "reason": "ya no puede",
                    },
                }
            ],
        },
        parsed(),
    )
    assert out and out.ops[0].params == {"lead": "L1", "reason": "ya no puede"}


def test_cambios_del_propietario_no_se_filtran_con_los_campos_de_la_publicacion():
    out = validate_intent(
        {
            "intent": "actions",
            "ops": [
                {
                    "action": "edit_owner",
                    "params": {"owner": "O1", "changes": {"email": "c@x.co", "phone": "+57300"}},
                }
            ],
        },
        parsed(),
    )
    assert out and out.ops[0].params["changes"] == {"email": "c@x.co", "phone": "+57300"}
    assert out.rejected_fields == []


def test_consulta_que_la_persona_no_tiene_no_pasa():
    caps = [{"name": "list_appointments", "mode": "query", "description": "Citas"}]
    p = parsed(member={"name": "Ana", "can_edit": False}, capabilities=caps)
    op = {"action": "owner_details", "params": {"owner": "O1"}}
    assert validate_intent({"intent": "query", "ops": [op]}, p) is None


def test_el_contexto_marca_consultas_y_cambios_y_lleva_las_citas_con_referencia():
    text = build_input(parsed())
    assert "list_appointments [consulta]" in text and "create_appointment [cambio]" in text
    assert "Citas abiertas próximas" in text and '"ref": "A1"' in text
    assert '"advisor": "Ana"' in text


def test_el_prompt_pide_la_hora_y_el_motivo_y_prohibe_ids():
    assert "HORA" in COPILOT_SYSTEM and "pregúntala" in COPILOT_SYSTEM
    assert "motivo" in COPILOT_SYSTEM and "_id" in COPILOT_SYSTEM
    assert "platform_only" in COPILOT_SYSTEM and "documento" in COPILOT_SYSTEM


def test_esquema_de_capacidad_con_modo():
    assert parsed().capabilities[2].mode == "change"
    assert parsed(capabilities=[{"name": "x"}]).capabilities[0].mode == "change"
    with pytest.raises(ValidationError):
        parsed(capabilities=[{"name": "x", "mode": "borrar"}])
    many = [{"ref": f"L{i}"} for i in range(1, 91)]
    assert len(parsed(leads=many).leads) == 90
