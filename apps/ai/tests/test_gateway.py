"""Cliente del bot-gateway: cabeceras, reintentos, normalización y 409 con available_slots."""

import httpx
import pytest
import respx
from conftest import BASE, GW, TENANT_ID

from tools.gateway import BACKOFF_SECONDS, GatewayClient, normalize_response


@respx.mock
async def test_envia_cabeceras_y_ruta(gateway):
    route = respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"properties": []}})
    )
    res = await gateway.search_properties(TENANT_ID, {"zone": "norte"}, 6)
    req = route.calls.last.request
    assert req.headers["authorization"] == "Bearer svc-key"
    assert req.headers["x-tenant-id"] == TENANT_ID
    assert res["success"] is True and res["status_code"] == 200


@respx.mock
async def test_reintenta_5xx_con_backoff_y_termina_ok():
    sleeps: list[float] = []

    async def fake_sleep(s: float) -> None:
        sleeps.append(s)

    gw = GatewayClient(BASE, "k", TENANT_ID, sleep=fake_sleep)
    route = respx.post(f"{GW}/update-lead").mock(
        side_effect=[
            httpx.Response(502, json={"success": False, "error": "bad gateway"}),
            httpx.ConnectError("boom"),
            httpx.Response(200, json={"success": True, "data": {"lead_id": "x"}}),
        ]
    )
    res = await gw.update_lead({"tenant_id": TENANT_ID, "phone": "+57300"})
    await gw.aclose()
    assert res["success"] is True
    assert route.call_count == 3
    assert sleeps == [0.5, 1.0]


@respx.mock
async def test_agota_reintentos_en_5xx_y_devuelve_error():
    sleeps: list[float] = []

    async def fake_sleep(s: float) -> None:
        sleeps.append(s)

    gw = GatewayClient(BASE, "k", TENANT_ID, sleep=fake_sleep)
    route = respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(500, json={"success": False, "error": "db"})
    )
    res = await gw.create_escalation({"tenant_id": TENANT_ID})
    await gw.aclose()
    assert route.call_count == 4  # 1 intento + 3 reintentos
    assert sleeps == list(BACKOFF_SECONDS)
    assert res["success"] is False and res["status_code"] == 500


@respx.mock
async def test_error_de_red_persistente():
    async def no_sleep(_: float) -> None: ...

    gw = GatewayClient(BASE, "k", TENANT_ID, sleep=no_sleep)
    respx.post(f"{GW}/search-properties").mock(side_effect=httpx.ConnectError("sin red"))
    res = await gw.search_properties(TENANT_ID, {}, 5)
    await gw.aclose()
    assert res["success"] is False and res["error_code"] == "NETWORK_ERROR"


@respx.mock
async def test_timeout_se_marca():
    async def no_sleep(_: float) -> None: ...

    gw = GatewayClient(BASE, "k", TENANT_ID, retries=1, sleep=no_sleep)
    respx.post(f"{GW}/search-properties").mock(side_effect=httpx.ReadTimeout("lento"))
    res = await gw.search_properties(TENANT_ID, {}, 5)
    await gw.aclose()
    assert res["error_code"] == "TIMEOUT"


@respx.mock
async def test_4xx_no_se_reintenta(gateway):
    route = respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(404, json={"success": False, "error": "Lead not found"})
    )
    res = await gateway.create_appointment({"tenant_id": TENANT_ID})
    assert route.call_count == 1
    assert res["status_code"] == 404 and res["error"] == "Lead not found"


@respx.mock
async def test_409_conserva_available_slots(gateway):
    slots = [{"day": "Lunes", "day_of_week": 1, "start": "09:00", "end": "12:00"}]
    respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(
            409,
            json={
                "success": False,
                "requires_approval": True,
                "available_slots": slots,
                "error": "fuera de disponibilidad",
            },
        )
    )
    res = await gateway.create_appointment({"tenant_id": TENANT_ID})
    assert res["success"] is False
    assert res["available_slots"] == slots  # el `_edge` legado lo perdía
    assert res["requires_approval"] is True and res["status_code"] == 409


@respx.mock
async def test_get_y_patch_usan_metodo_correcto(gateway):
    g = respx.get(f"{GW}/get-appointments").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"appointments": []}})
    )
    p = respx.patch(f"{GW}/cancel-appointment").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {}})
    )
    await gateway.get_appointments({"tenant_id": TENANT_ID, "lead_id": "l"})
    await gateway.cancel_appointment({"tenant_id": TENANT_ID, "appointment_id": "a"})
    assert g.calls.last.request.url.params["lead_id"] == "l"
    assert p.called


@respx.mock
async def test_respuesta_no_json(gateway):
    respx.post(f"{GW}/update-lead").mock(return_value=httpx.Response(200, text="ok"))
    res = await gateway.update_lead({})
    assert res["success"] is True


def test_normalize_error_objeto():
    res = normalize_response(
        400, {"success": False, "error": {"code": "VALIDATION", "message": "malo", "details": [1]}}
    )
    assert res["error"] == "malo" and res["error_code"] == "VALIDATION"
    assert res["error_details"] == [1] and res["status_code"] == 400


def test_normalize_4xx_sin_success_fuerza_false():
    assert normalize_response(403, {"error": "x"})["success"] is False


@pytest.mark.parametrize("base", ["http://api.test", "http://api.test/"])
async def test_base_url_con_o_sin_barra(base):
    gw = GatewayClient(base, "k", TENANT_ID)
    assert gw._base == "http://api.test/internal/bot"
    await gw.aclose()


@respx.mock
async def test_sec27_envia_el_turno_en_las_rutas_de_lead():
    """SEC-27: la API exige `X-Bot-Turn` en leads y citas; el cliente lo manda en TODAS."""
    turn = "bt1.payload.firma"
    gw = GatewayClient(BASE, "svc-key", TENANT_ID, turn_token=turn)
    ok = httpx.Response(200, json={"success": True, "data": {}})
    routes = [
        respx.get(f"{GW}/get-lead-context").mock(return_value=ok),
        respx.post(f"{GW}/update-lead").mock(return_value=ok),
        respx.post(f"{GW}/create-appointment").mock(return_value=ok),
        respx.post(f"{GW}/create-escalation").mock(return_value=ok),
    ]
    await gw.get_lead_context(TENANT_ID, "+573001112233")
    await gw.update_lead({"tenant_id": TENANT_ID, "lead_id": "x"})
    await gw.create_appointment({"tenant_id": TENANT_ID, "lead_id": "x"})
    await gw.create_escalation({"tenant_id": TENANT_ID, "reason": "humano"})
    await gw.aclose()
    for route in routes:
        assert route.calls.last.request.headers["X-Bot-Turn"] == turn
    assert gw.has_turn is True


@respx.mock
async def test_sec27_sin_turno_no_inventa_cabecera(gateway):
    route = respx.post(f"{GW}/update-lead").mock(
        return_value=httpx.Response(403, json={"success": False, "error": {"code": "FORBIDDEN"}})
    )
    res = await gateway.update_lead({"tenant_id": TENANT_ID, "lead_id": "x"})
    assert "x-bot-turn" not in route.calls.last.request.headers
    assert res["success"] is False and res["status_code"] == 403
