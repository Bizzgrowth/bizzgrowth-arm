"""Si la API avisa `missing_phone` al agendar (el lead escribió con el número oculto), la
herramienta `solicitar_cita` le da al modelo la instrucción de pedir un celular de contacto, sin
bloquear ni cancelar la cita. Con celular registrado, no hay instrucción.
"""

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, PROP_A, TENANT_ID

from tools.runtime import ToolRuntime
from tools.runtime.appointments import MISSING_PHONE_NOTE
from tools.state import RunState

VISIT = "2026-11-25T08:00:00-05:00"


def ok(data, status=200):
    return httpx.Response(status, json={"success": True, "data": data})


def _runtime(gateway) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID)
    return ToolRuntime(gateway, state, max_properties=3)


def _mock(extra: dict):
    respx.post(f"{GW}/create-appointment").mock(
        return_value=ok(
            {
                "appointment_id": "ap1",
                "pending_approval": False,
                "appointment": {"status": "scheduled"},
                **extra,
            },
            201,
        )
    )
    respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))


@respx.mock
async def test_sin_celular_la_herramienta_pide_pedirlo(gateway):
    _mock({"missing_phone": True})
    res = await _runtime(gateway).execute(
        "solicitar_cita", {"scheduled_at": VISIT, "property_id": PROP_A}
    )
    assert res["success"] is True
    assert res["phone_note"] == MISSING_PHONE_NOTE
    assert "pídele un celular" in res["phone_note"]
    # No bloquea: la cita quedó creada y el aviso al equipo salió.
    assert res["data"]["appointment_id"] == "ap1"


@respx.mock
async def test_con_celular_no_hay_instruccion(gateway):
    _mock({})
    res = await _runtime(gateway).execute(
        "solicitar_cita", {"scheduled_at": VISIT, "property_id": PROP_A}
    )
    assert "phone_note" not in res
