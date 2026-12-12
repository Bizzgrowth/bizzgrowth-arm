"""La IA marca «no contactar» (Ley 2300) con actualizar_lead(no_contactar=true).

La intención la decide el modelo (en cualquier idioma); la herramienta solo la manda a la pasarela
como `no_contact`, que deja al cliente sin mensajes proactivos (recordatorios, seguimientos…).
"""

import json

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, TENANT_ID

from agent.assistant.core import CORE_RULES
from tools.declarations import DECLARATIONS
from tools.runtime import ToolRuntime
from tools.runtime.common import NO_CONTACT_NOTE
from tools.state import RunState


def _runtime(gateway) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID)
    return ToolRuntime(gateway, state, max_properties=3)


@respx.mock
async def test_no_contactar_va_a_la_pasarela_y_devuelve_la_nota(gateway):
    route = respx.post(f"{GW}/update-lead").mock(
        return_value=httpx.Response(
            200, json={"success": True, "data": {"lead_id": LEAD_ID, "no_contact": True}}
        )
    )
    rt = _runtime(gateway)
    res = await rt.execute("actualizar_lead", {"no_contactar": True})
    body = json.loads(route.calls.last.request.content)
    assert body["no_contact"] is True
    assert res["note"] == NO_CONTACT_NOTE


@respx.mock
async def test_sin_no_contactar_no_se_envia_el_campo(gateway):
    route = respx.post(f"{GW}/update-lead").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"lead_id": LEAD_ID}})
    )
    rt = _runtime(gateway)
    await rt.execute("actualizar_lead", {"zone": "Chía", "no_contactar": False})
    body = json.loads(route.calls.last.request.content)
    assert "no_contact" not in body


def test_la_regla_y_el_parametro_estan_declarados():
    decl = next(d for d in DECLARATIONS if d["name"] == "actualizar_lead")
    assert decl["parameters"]["properties"]["no_contactar"]["type"] == "BOOLEAN"
    assert "actualizar_lead(no_contactar=true)" in CORE_RULES
    assert "Ley 2300" in CORE_RULES
