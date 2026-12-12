"""(SEC-28): el asistente nunca cierra un lead (won/lost); solo deja una sugerencia."""

import datetime as dt
import json

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, TENANT_ID

from agent.prompts import build_system_instruction
from tools.declarations import DECLARATIONS
from tools.runtime import CLOSE_SUGGESTION_NOTE, VALID_LEAD_STATUSES, ToolRuntime
from tools.state import RunState


def make_runtime(gateway) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID)
    return ToolRuntime(gateway, state, max_properties=3)


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def body_of(route) -> dict:
    return json.loads(route.calls.last.request.content)


def test_estados_validos_sin_cierres():
    assert "won" not in VALID_LEAD_STATUSES and "lost" not in VALID_LEAD_STATUSES


def test_declaracion_ofrece_sugerir_cierre_y_no_won_en_status():
    decl = next(d for d in DECLARATIONS if d["name"] == "actualizar_lead")
    props = decl["parameters"]["properties"]
    assert "'won'" not in props["status"]["description"]
    assert "sugerir_cierre" in props and "motivo_cierre" in props


def test_prompt_prohibe_cerrar_clientes():
    prompt = build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt="",
        rag_context="",
        now=dt.datetime(2026, 11, 6, 15, 0, tzinfo=dt.UTC),
        catalog_url="https://app.test/p/amarilo/propiedades",
    )
    assert "NUNCA des por cerrado a un cliente" in prompt
    assert "sugerir_cierre" in prompt


@respx.mock
async def test_sugerir_cierre_envia_sugerencia_y_no_estado(gateway):
    route = respx.post(f"{GW}/update-lead").mock(
        return_value=ok({"lead_id": LEAD_ID, "close_suggestion": "pending_review"})
    )
    rt = make_runtime(gateway)
    res = await rt.execute(
        "actualizar_lead",
        {"sugerir_cierre": "won", "motivo_cierre": "Dijo que ya firmó la promesa"},
    )
    body = body_of(route)
    assert "status" not in body
    assert body["close_suggestion"] == {"status": "won", "reason": "Dijo que ya firmó la promesa"}
    assert res["note"] == CLOSE_SUGGESTION_NOTE
    assert "close_suggested" in rt.state.actions


@respx.mock
async def test_status_won_del_modelo_se_convierte_en_sugerencia(gateway):
    """Aunque el modelo insista con status='lost', nunca viaja como estado."""
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    await rt.execute("actualizar_lead", {"status": "lost", "notes": "Compró con otra"})
    body = body_of(route)
    assert "status" not in body
    assert body["close_suggestion"] == {"status": "lost"}
    assert body["notes"] == "Compró con otra"


@respx.mock
async def test_sugerir_cierre_invalido_se_ignora(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    res = await rt.execute("actualizar_lead", {"sugerir_cierre": "vendido"})
    assert res["success"] and route.call_count == 0


@respx.mock
async def test_estado_intermedio_se_mantiene(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    await rt.execute("actualizar_lead", {"status": "negotiating"})
    body = body_of(route)
    assert body["status"] == "negotiating" and "close_suggestion" not in body
