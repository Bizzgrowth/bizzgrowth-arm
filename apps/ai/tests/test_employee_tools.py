"""«Empleado IA»: ficha de propiedad, datos de la inmobiliaria, pausa y cupos ocupados."""

import json

import httpx
import pytest
import respx
from conftest import BASE, GW, LEAD_ID, PROP_A, TENANT_ID, make_payload

from agent.assistant import resolve_payload
from agent.confidential import redact_for_model
from agent.engine.guard import model_view
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.state import RunState


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def body_of(route) -> dict:
    return json.loads(route.calls.last.request.content)


async def _no_sleep(_: float) -> None:
    return None


@pytest.fixture
async def turn_gateway():
    turn = "turno-firmado"
    gw = GatewayClient(BASE, "svc-key", TENANT_ID, sleep=_no_sleep, turn_token=turn)
    yield gw
    await gw.aclose()


def runtime(gw, **kw) -> ToolRuntime:
    return ToolRuntime(gw, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID, **kw))


FICHA = {
    "id": PROP_A,
    "property_code": "HOR-104",
    "title": "Apartamento en Laureles",
    "description": "Balcón,   parqueadero cubierto y vista a la montaña.",
    "property_type": "apartment",
    "operation_type": "sale",
    "status": "active",
    "price": 430_000_000,
    "rent_price": None,
    "admin_fee": 380_000,
    "currency": "COP",
    "city": "Medellín",
    "zone": "Laureles",
    "location_label": "Laureles, Medellín",
    "address": None,
    "location_precision": "approximate",
    "bedrooms": 3,
    "bathrooms": 2,
    "parking_spots": 1,
    "stratum": 5,
    "amenities": ["Piscina", "Gimnasio"],
    "images": ["https://cdn.test/a/1.jpg", "https://cdn.test/a/2.jpg"],
    "videos": [],
    "photos_count": 2,
    "videos_count": 0,
    "url": "https://app.test/p/horizonte/propiedades/a",
}


# ---------------------------------------------------------------------- ver_propiedad


@respx.mock
async def test_ficha_completa_sin_urls_y_queda_vista_para_el_album(gateway):
    route = respx.post(f"{GW}/get-property").mock(return_value=ok({"property": FICHA}))
    rt = runtime(gateway)
    res = await rt.execute("ver_propiedad", {"property_id": PROP_A})
    assert res["success"] and body_of(route) == {"tenant_id": TENANT_ID, "property_id": PROP_A}
    view = res["data"]["property"]
    assert view["stratum"] == 5 and view["amenities"] == ["Piscina", "Gimnasio"]
    assert view["description"] == "Balcón, parqueadero cubierto y vista a la montaña."
    assert view["location_precision"] == "approximate" and "address" not in view
    assert "images" not in view and view["photos_count"] == 2
    # Registrada: el álbum y enviar_media funcionan con ella en este turno.
    assert PROP_A in rt.state.properties_seen
    assert rt.auto_queue_album(PROP_A)


@respx.mock
async def test_ficha_por_referencia_tambien_si_llega_en_property_id(gateway):
    route = respx.post(f"{GW}/get-property").mock(return_value=ok({"property": FICHA}))
    rt = runtime(gateway)
    await rt.execute("ver_propiedad", {"property_id": "HOR-104"})
    assert body_of(route) == {"tenant_id": TENANT_ID, "property_code": "HOR-104"}
    res = await rt.execute("ver_propiedad", {})
    assert res["success"] is False and route.call_count == 1


@respx.mock
async def test_ficha_no_activa_se_trata_como_no_disponible(gateway):
    respx.post(f"{GW}/get-property").mock(
        return_value=httpx.Response(
            409,
            json={
                "success": False,
                "error": {"code": "PROPERTY_NOT_AVAILABLE", "message": "Ya no está disponible"},
            },
        )
    )
    rt = runtime(gateway)
    res = await rt.execute("ver_propiedad", {"property_id": PROP_A})
    assert res["success"] is False and res["error_code"] == "PROPERTY_NOT_AVAILABLE"
    assert rt.state.is_unavailable(PROP_A) and PROP_A not in rt.state.properties_seen
    # Y después no se ofrece ni se agenda.
    again = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert again["property_available"] is False


@respx.mock
async def test_ficha_con_precio_oculto_avisa_que_no_lo_de(gateway):
    hidden = {**FICHA, "price": None, "rent_price": None, "admin_fee": None, "show_prices": False}
    respx.post(f"{GW}/get-property").mock(return_value=ok({"property": hidden}))
    res = await runtime(gateway).execute("ver_propiedad", {"property_id": PROP_A})
    view = res["data"]["property"]
    assert "price" not in view and view["price_hidden"] is True and "no publica" in view["note"]


@respx.mock
async def test_ficha_inexistente_es_un_no_encontrado_generico(gateway):
    respx.post(f"{GW}/get-property").mock(
        return_value=httpx.Response(
            404, json={"success": False, "error": {"code": "NOT_FOUND", "message": "No"}}
        )
    )
    res = await runtime(gateway).execute("ver_propiedad", {"property_id": PROP_A})
    assert model_view("ver_propiedad", res)["success"] is False


# -------------------------------------------------------------------- info_inmobiliaria


INFO = {
    "name": "Inmobiliaria Horizonte",
    "headline": "Construimos hogares",
    "description": "Constructora con 20 años en Medellín.",
    "city": "Medellín",
    "address": "Cra 43A # 1-50",
    "working_hours": {"start": "08:00", "end": "18:00", "days": [1, 2, 3, 4, 5]},
    "timezone": "America/Bogota",
    "contact": {"whatsapp": "+573001112233", "phone": None, "email": "hola@horizonte.test"},
    "social": {"instagram": "https://instagram.com/horizonte", "facebook": None, "website": None},
    "catalog_url": "https://app.test/p/horizonte",
    "show_prices": True,
}


@respx.mock
async def test_info_publica_sobrevive_al_filtro_de_confidencialidad_y_se_cachea(gateway):
    route = respx.post(f"{GW}/get-tenant-info").mock(return_value=ok(INFO))
    rt = runtime(gateway)
    res = await rt.execute("info_inmobiliaria", {})
    seen = model_view("info_inmobiliaria", redact_for_model(res))["data"]
    # `phone`/`email`/`whatsapp` se reservan para personas: el contacto PÚBLICO va con otras claves.
    assert (
        seen["whatsapp_publico"] == "+573001112233"
        and seen["correo_publico"] == "hola@horizonte.test"
    )
    assert (
        seen["nombre"] == "Inmobiliaria Horizonte"
        and seen["catalogo"] == "https://app.test/p/horizonte"
    )
    assert "telefono_publico" not in seen and "facebook" not in seen
    await rt.execute("info_inmobiliaria", {})
    assert route.call_count == 1 and body_of(route) == {"tenant_id": TENANT_ID}


# ------------------------------------------------------------------ pausar_conversacion


@respx.mock
async def test_pausa_llama_a_la_pasarela_y_marca_el_turno(turn_gateway):
    route = respx.post(f"{GW}/pause-conversation").mock(
        return_value=ok({"paused": True, "already_paused": False, "conversation_id": "c1"})
    )
    rt = runtime(turn_gateway)
    res = await rt.execute(
        "pausar_conversacion", {"motivo": "bot_detected", "detalle": "Menú numerado 5 veces"}
    )
    assert res["success"] and "NO le respondas" in res["note"]
    assert body_of(route) == {
        "tenant_id": TENANT_ID,
        "reason": "bot_detected",
        "detail": "Menú numerado 5 veces",
    }
    assert route.calls.last.request.headers["x-bot-turn"] == "turno-firmado"
    assert rt.state.agent_paused == {"reason": "bot_detected", "detail": "Menú numerado 5 veces"}
    assert "conversation_paused" in rt.state.actions


@pytest.mark.parametrize(
    "args", [{"motivo": "aburrido", "detalle": "no sé"}, {"motivo": "abuse", "detalle": "x"}]
)
@respx.mock
async def test_pausa_con_argumentos_invalidos_no_llama(turn_gateway, args):
    route = respx.post(f"{GW}/pause-conversation").mock(return_value=ok({"paused": True}))
    rt = runtime(turn_gateway)
    res = await rt.execute("pausar_conversacion", args)
    assert res["success"] is False and route.call_count == 0 and rt.state.agent_paused is None


@respx.mock
async def test_pausa_sin_turno_o_con_falla_no_se_queda_callado(gateway, turn_gateway):
    route = respx.post(f"{GW}/pause-conversation").mock(return_value=httpx.Response(500))
    no_turn = runtime(gateway)
    res = await no_turn.execute("pausar_conversacion", {"motivo": "spam", "detalle": "publicidad"})
    assert res["success"] is False and route.call_count == 0 and no_turn.state.agent_paused is None
    failed = runtime(turn_gateway)
    res = await failed.execute("pausar_conversacion", {"motivo": "spam", "detalle": "publicidad"})
    assert res["success"] is False and "Sigue atendiendo" in res["error"]
    assert failed.state.agent_paused is None and route.call_count >= 1


@respx.mock
async def test_pausa_en_el_primer_turno_trae_la_instruccion_de_la_api(turn_gateway):
    """La API rechaza la pausa en el primer turno (409) y la IA lee qué hacer."""
    instruccion = "No se pausa en el primer mensaje: es un cliente real. Atiéndelo."
    respx.post(f"{GW}/pause-conversation").mock(
        return_value=httpx.Response(
            409,
            json={"success": False, "error": {"code": "CONFLICT", "message": instruccion}},
        )
    )
    rt = runtime(turn_gateway)
    res = await rt.execute("pausar_conversacion", {"motivo": "abuse", "detalle": "muy molesto"})
    assert res == {"success": False, "error": instruccion}
    assert rt.state.agent_paused is None and "conversation_paused" not in rt.state.actions


# ------------------------------------------------------------------- habilitación


def test_herramientas_nuevas_por_defecto_y_apagadas_si_la_api_no_las_lista():
    default = resolve_payload(make_payload())
    assert {"ver_propiedad", "info_inmobiliaria", "pausar_conversacion"} <= set(default.tools)
    old_api = resolve_payload(
        make_payload(assistant_config={"tools": ["buscar_propiedades", "crear_escalacion"]})
    )
    assert not {"ver_propiedad", "info_inmobiliaria", "pausar_conversacion"} & set(old_api.tools)


# --------------------------------------------------------------- cupo ocupado (agenda)


def slot_taken(alternatives):
    return httpx.Response(
        409,
        json={
            "success": False,
            "reason": "slot_taken",
            "error": {"code": "SLOT_TAKEN", "message": "Ese cupo ya no está libre"},
            "alternatives": alternatives,
        },
    )


FREE = [{"start": "2026-11-07T10:00:00-05:00", "label": "sábado 7 nov, 10:00"}]


@respx.mock
async def test_cupo_ocupado_sin_alternativas_consulta_otra_vez_los_cupos_reales(gateway):
    respx.post(f"{GW}/create-appointment").mock(return_value=slot_taken([]))
    slots = respx.post(f"{GW}/get-free-slots").mock(return_value=ok({"slots": FREE}))
    rt = runtime(gateway)
    res = await rt.execute(
        "solicitar_cita", {"scheduled_at": "2026-11-07T09:00:00-05:00", "property_id": PROP_A}
    )
    assert res["success"] is False and res["alternatives"] == FREE
    assert "sábado 7 nov, 10:00" in res["message_for_client"]
    assert body_of(slots)["property_id"] == PROP_A
    view = model_view("solicitar_cita", res)
    assert view["alternatives"] == FREE and "error" not in view["message_for_client"].lower()


@respx.mock
async def test_reprogramar_con_cupo_ocupado_ofrece_horas_reales(gateway):
    respx.post(f"{GW}/reschedule-appointment").mock(return_value=slot_taken([]))
    respx.post(f"{GW}/get-free-slots").mock(return_value=ok({"slots": FREE}))
    rt = runtime(
        gateway,
        appointments=[
            {
                "id": "ap1",
                "status": "scheduled",
                "scheduled_at": "2026-11-06T15:00:00-05:00",
                "property_id": PROP_A,
            }
        ],
    )
    res = await rt.execute("reprogramar_cita", {"scheduled_at": "2026-11-07T09:00:00-05:00"})
    assert res["alternatives"] == FREE and "sábado 7 nov, 10:00" in res["message_for_client"]


@respx.mock
async def test_cupo_ocupado_y_sin_ningun_cupo_ofrece_asesor_sin_hablar_de_errores(gateway):
    respx.post(f"{GW}/create-appointment").mock(return_value=slot_taken([]))
    respx.post(f"{GW}/get-free-slots").mock(return_value=ok({"slots": []}))
    res = await runtime(gateway).execute(
        "solicitar_cita", {"scheduled_at": "2026-11-07T09:00:00-05:00", "property_id": PROP_A}
    )
    text = res["message_for_client"]
    assert "asesor" in text and "error" not in text.lower() and "Déjame revisar" not in text
