"""La IA marca la señal de interés (crédito/financiación, pidió visitar) con actualizar_lead.

La decide el modelo (en cualquier idioma); la herramienta solo la valida y la manda a la pasarela
como `signals`, que alimenta la alerta de cliente caliente al asesor.
"""

import json

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, TENANT_ID

from agent.assistant.sections.memory import MEMORY_RULES
from tools.declarations import DECLARATIONS
from tools.runtime import ToolRuntime
from tools.state import RunState


def _runtime(gateway) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID)
    return ToolRuntime(gateway, state, max_properties=3)


def _ok():
    return httpx.Response(200, json={"success": True, "data": {"lead_id": LEAD_ID}})


@respx.mock
async def test_senal_financiacion_va_a_la_pasarela(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=_ok())
    rt = _runtime(gateway)
    await rt.execute("actualizar_lead", {"senal_interes": "financing"})
    body = json.loads(route.calls.last.request.content)
    assert body["signals"] == ["financing"]


@respx.mock
async def test_senal_visita_con_otros_datos(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=_ok())
    rt = _runtime(gateway)
    await rt.execute("actualizar_lead", {"senal_interes": "visit_request", "zone": "Chía"})
    body = json.loads(route.calls.last.request.content)
    assert body["signals"] == ["visit_request"]
    assert body["preferences"]["zones"] == ["Chía"]


@respx.mock
async def test_senal_desconocida_se_descarta(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=_ok())
    rt = _runtime(gateway)
    res = await rt.execute("actualizar_lead", {"senal_interes": "quiere_comprar_ya"})
    # Sin nada válido que guardar no se llama a la pasarela.
    assert route.call_count == 0 and res["success"]


def test_la_regla_y_el_parametro_estan_declarados():
    decl = next(d for d in DECLARATIONS if d["name"] == "actualizar_lead")
    assert "senal_interes" in decl["parameters"]["properties"]
    assert "senal_interes='financing'|'visit_request'" in MEMORY_RULES
