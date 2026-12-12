"""Tools del agente contra un bot-gateway simulado (respx)."""

import json

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, PROP_A, PROP_B, TENANT_ID, prop

from tools.runtime import ToolRuntime, clean_properties
from tools.state import RunState


def make_runtime(gateway, **state_kw) -> ToolRuntime:
    state = RunState(
        tenant_id=TENANT_ID,
        phone=state_kw.pop("phone", PHONE),
        lead_id=state_kw.pop("lead_id", LEAD_ID),
        **state_kw,
    )
    return ToolRuntime(gateway, state, max_properties=3)


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def body_of(route) -> dict:
    return json.loads(route.calls.last.request.content)


def search_ok(*props, total=None):
    return ok({"properties": list(props), "total": total if total is not None else len(props)})


# ------------------------------------------------------------------ buscar_propiedades


@respx.mock
async def test_busqueda_con_filtros_y_vistas(gateway):
    search = respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "Casa Norte"), prop(PROP_B, "Apto Sur"))
    )
    upd = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    views = respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 2}))
    rt = make_runtime(gateway)

    res = await rt.execute(
        "buscar_propiedades", {"operation_type": "sale", "price_max": 5e8, "zone": "Chapinero"}
    )

    assert res["success"] and len(res["data"]["properties"]) == 2
    assert body_of(search)["filters"] == {
        "operation_type": "sale",
        "price_max": 5e8,
        "zone": "Chapinero",
    }
    assert body_of(search)["limit"] == 10 and body_of(search)["tenant_id"] == TENANT_ID  # list_max
    # El modelo no ve URLs de media, solo conteos
    first = res["data"]["properties"][0]
    assert "images" not in first and first["images_count"] == 3
    # Auto-actualiza el lead con preferencias y registra vistas
    assert body_of(upd)["preferences"]["budget_max"] == 5e8
    assert body_of(upd)["preferences"]["zones"] == ["Chapinero"]
    assert body_of(views)["property_ids"] == [PROP_A, PROP_B]
    assert set(rt.state.properties_seen) == {PROP_A, PROP_B}


@respx.mock
async def test_busqueda_filtros_invalidos_se_ignoran(gateway):
    search = respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "A"), prop(PROP_B, "B"))
    )
    rt = make_runtime(gateway, lead_id=None, phone=None)
    await rt.execute(
        "buscar_propiedades",
        {"operation_type": "swap", "property_type": "castle", "price_max": -5, "bedrooms_min": -1},
    )
    assert "filters" not in body_of(search)


@respx.mock
async def test_busqueda_amplia_sin_cambiar_operacion_y_marca_no_exact(gateway):
    calls: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        f = body.get("filters", {})
        if "zone" in f:
            return search_ok()
        return search_ok(prop(PROP_A, "Alternativa"))

    respx.post(f"{GW}/search-properties").mock(side_effect=handler)
    rt = make_runtime(gateway, lead_id=None, phone=None)
    res = await rt.execute(
        "buscar_propiedades", {"operation_type": "sale", "zone": "Usaquén", "price_max": 1e9}
    )
    assert res["data"]["no_exact_match"] is True
    assert all(c["filters"].get("operation_type") == "sale" for c in calls)
    assert "zone" not in calls[-1]["filters"]


@respx.mock
async def test_busqueda_sin_resultados_no_marca_no_exact(gateway):
    respx.post(f"{GW}/search-properties").mock(return_value=search_ok())
    rt = make_runtime(gateway, lead_id=None, phone=None)
    res = await rt.execute("buscar_propiedades", {})
    assert res["data"]["properties"] == [] and "no_exact_match" not in res["data"]


@respx.mock
async def test_busqueda_repetida_usa_cache_del_turno(gateway):
    route = respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "A"), prop(PROP_B, "B"))
    )
    rt = make_runtime(gateway, lead_id=None, phone=None)
    await rt.execute("buscar_propiedades", {"zone": "x"})
    await rt.execute("buscar_propiedades", {"zone": "x"})
    assert route.call_count == 1 and rt.state.total_calls() == 2


@respx.mock
async def test_actualizar_lead_no_se_cachea(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    await rt.execute("actualizar_lead", {"status": "interested"})
    await rt.execute("actualizar_lead", {"status": "interested"})
    assert route.call_count == 2


def test_clean_properties_descarta_sin_precio_ni_fotos_y_recorta():
    props = [
        prop("1", "ok1"),
        prop("2", "sin fotos", images=0),
        {**prop("3", "sin precio"), "price": 0, "rent_price": None},
        prop("4", "ok2"),
        prop("5", "ok3"),
        prop("6", "ok4"),
    ]
    res = clean_properties({"success": True, "data": {"properties": props, "total": 6}}, 3)
    assert [p["id"] for p in res["data"]["properties"]] == ["1", "4", "5"]
    assert res["data"]["total"] == 4


def test_clean_properties_tolera_none():
    p = {**prop("1", "x"), "price": None, "rent_price": 1200000}
    res = clean_properties({"success": True, "data": {"properties": [p], "total": 1}}, 3)
    assert len(res["data"]["properties"]) == 1


@respx.mock
async def test_busqueda_bodega_es_tipo_valido(gateway):
    search = respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "Bodega Itagüí"))
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    rt = make_runtime(gateway)
    await rt.execute("buscar_propiedades", {"property_type": "warehouse"})
    first = json.loads(search.calls[0].request.content)
    assert first["filters"]["property_type"] == "warehouse"


# ------------------------------------------------------------------ actualizar_lead


@respx.mock
async def test_actualizar_lead_contrato(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    await rt.execute(
        "actualizar_lead",
        {
            "operation_type": "rent",
            "budget_max": 4_000_000,
            "zone": "Usaquén",
            "city": "Bogotá",
            "property_type": "apartment",
            "name": "Ana Gómez",
            "status": "qualified",
            "notes": "Prefiere piso alto",
        },
    )
    b = body_of(route)
    assert b["phone"] == PHONE and b["name"] == "Ana Gómez" and b["status"] == "qualified"
    assert b["notes"] == "Prefiere piso alto"  # el zod legado lo descartaba
    assert b["preferences"] == {
        "operation_type": "rent",
        "budget_max": 4_000_000,
        "zones": ["Usaquén"],
        "city": "Bogotá",
        "property_type": ["apartment"],
    }
    assert "lead_updated" in rt.state.actions and rt.state.lead_name == "Ana Gómez"


@respx.mock
async def test_actualizar_lead_descarta_valores_invalidos(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    res = await rt.execute(
        "actualizar_lead", {"status": "raro", "budget_max": 0, "budget_min": -3, "name": "Ana"}
    )
    assert res["success"]
    assert body_of(route) == {"tenant_id": TENANT_ID, "phone": PHONE, "name": "Ana"}


@respx.mock
async def test_actualizar_lead_sin_cambios_no_llama(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    res = await rt.execute("actualizar_lead", {"status": "inventado"})
    assert res["success"] and route.call_count == 0


async def test_actualizar_lead_sin_identidad_falla(gateway):
    rt = make_runtime(gateway, phone=None, lead_id=None)
    res = await rt.execute("actualizar_lead", {"name": "x"})
    assert res["success"] is False


@respx.mock
async def test_actualizar_lead_instagram_sin_telefono_usa_lead_id(gateway):
    """Instagram/Messenger: sin teléfono el lead se identifica por su id (acotado por el turno)."""
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway, phone=None)
    res = await rt.execute("actualizar_lead", {"zone": "Laureles", "telefono": "300 123 4567"})
    assert res["success"]
    body = body_of(route)
    assert body["lead_id"] == LEAD_ID and "phone" not in body
    assert body["contact_phone"] == "3001234567"
    assert body["preferences"] == {"zones": ["Laureles"]}


@respx.mock
async def test_actualizar_lead_telefono_invalido_se_ignora(gateway):
    route = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway, phone=None)
    await rt.execute("actualizar_lead", {"name": "Ana", "telefono": "llámame"})
    assert "contact_phone" not in body_of(route)


@respx.mock
async def test_actualizar_lead_nuevo_captura_lead_id(gateway):
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID, "is_new": True}))
    rt = make_runtime(gateway, lead_id=None)
    await rt.execute("actualizar_lead", {"name": "Nuevo"})
    assert rt.state.lead_id == LEAD_ID


# ------------------------------------------------------------------ crear_escalacion


@respx.mock
async def test_escalacion_contrato_sin_uuid_vacios(gateway):
    route = respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"escalation_id": "e1", "ticket_number": 7}}
        )
    )
    rt = make_runtime(gateway, lead_id=None, conversation_id=None)
    res = await rt.execute(
        "crear_escalacion",
        {"reason": "negotiation", "reason_detail": "pide descuento", "priority": "high"},
    )
    b = body_of(route)
    assert res["success"] and rt.state.escalated
    assert "lead_id" not in b and "conversation_id" not in b  # nunca ""
    assert b["reason"] == "negotiation" and b["priority"] == "high" and b["origin"] == "automatic"
    assert rt.state.actions == ["escalation_created"]


@respx.mock
async def test_escalacion_incluye_lead_y_conversacion(gateway):
    route = respx.post(f"{GW}/create-escalation").mock(
        return_value=ok({"escalation_id": "e1", "ticket_number": 1})
    )
    rt = make_runtime(gateway, conversation_id="c" * 8, lead_name="Juan")
    await rt.execute("crear_escalacion", {"reason": "complaint"})
    b = body_of(route)
    assert b["lead_id"] == LEAD_ID and b["conversation_id"] == "c" * 8
    assert b["reporter_name"] == "Juan"


@respx.mock
async def test_escalacion_dedup_200_es_exito(gateway):
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "deduplicated": True,
                "action": "updated",
                "data": {"escalation_id": "e1", "ticket_number": 9},
            },
        )
    )
    rt = make_runtime(gateway)
    res = await rt.execute("crear_escalacion", {"reason": "user_request"})
    assert res["success"] and res["ticket"] == 9 and rt.state.escalated
    assert rt.state.actions == ["escalation_updated"]


@respx.mock
async def test_escalacion_informativa_no_pausa_y_sigue_atendiendo(gateway):
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201,
            json={
                "success": True,
                "data": {"escalation_id": "e1", "ticket_number": 12, "paused": False},
            },
        )
    )
    rt = make_runtime(gateway)
    res = await rt.execute(
        "crear_escalacion",
        {"reason": "complex_question", "reason_detail": "La ficha no trae habitaciones"},
    )
    assert res["success"] and not rt.state.escalated
    assert "TÚ sigues atendiendo" in res["note_for_assistant"]
    assert rt.state.actions == ["escalation_created"]


@respx.mock
async def test_escalacion_valores_invalidos_se_normalizan(gateway):
    route = respx.post(f"{GW}/create-escalation").mock(return_value=ok({"escalation_id": "e"}))
    rt = make_runtime(gateway)
    await rt.execute("crear_escalacion", {"reason": "???", "priority": "urgentisimo"})
    assert body_of(route)["reason"] == "user_request" and body_of(route)["priority"] == "normal"


@respx.mock
async def test_escalacion_fallida_no_marca_escalated(gateway):
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(404, json={"success": False, "error": "Lead not found"})
    )
    rt = make_runtime(gateway)
    res = await rt.execute("crear_escalacion", {"reason": "complaint"})
    assert not res["success"] and not rt.state.escalated


# ------------------------------------------------------------------ disponibilidad / citas

SLOTS = [{"day": "Lunes", "day_of_week": 1, "start": "09:00", "end": "12:00"}]
FUTURE_MONDAY = "2026-12-07T10:00:00-05:00"  # lunes
FUTURE_TUESDAY = "2026-12-08T10:00:00-05:00"
FREE = [
    {
        "start": "2026-12-07T10:00:00-05:00",
        "end": "2026-12-07T11:00:00-05:00",
        "label": "lunes 7 de diciembre, 10:00 a. m.",
    },
    {
        "start": "2026-12-07T15:00:00-05:00",
        "end": "2026-12-07T16:00:00-05:00",
        "label": "lunes 7 de diciembre, 3:00 p. m.",
    },
]


def free_slots(slots=FREE, **extra):
    return ok(
        {
            "timezone": "America/Bogota",
            "duration_minutes": 60,
            "requires_approval": False,
            "slots": slots,
            **extra,
        }
    )


def slot_409(code="SLOT_TAKEN", reason="slot_taken", alternatives=FREE):
    return httpx.Response(
        409,
        json={
            "success": False,
            "reason": reason,
            "error": {"code": code, "message": "Ese horario acaba de ocuparse"},
            "alternatives": alternatives,
        },
    )


@respx.mock
async def test_consultar_disponibilidad_pide_cupos_libres(gateway):
    route = respx.post(f"{GW}/get-free-slots").mock(return_value=free_slots())
    rt = make_runtime(gateway)
    res = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert res["data"]["slots"] == FREE
    assert body_of(route) == {"tenant_id": TENANT_ID, "property_id": PROP_A, "lead_id": LEAD_ID}
    assert "lunes 7 de diciembre, 10:00 a. m." in res["message_for_client"]
    await rt.execute("consultar_disponibilidad", {"property_id": PROP_A, "desde": "2026-12-09"})
    assert body_of(route)["date_from"] == "2026-12-09"
    await rt.execute("consultar_disponibilidad", {"property_id": PROP_A, "desde": "el viernes"})
    assert "date_from" not in body_of(route)  # fecha inválida: se ignora
    assert (await rt.execute("consultar_disponibilidad", {}))["success"] is False


@respx.mock
async def test_consultar_disponibilidad_sin_cupos_no_inventa(gateway):
    respx.post(f"{GW}/get-free-slots").mock(return_value=free_slots([]))
    rt = make_runtime(gateway)
    res = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert res["success"] and "No hay cupos libres" in res["message_for_client"]


@respx.mock
async def test_solicitar_cita_ok_notifica_y_actualiza_lead(gateway):
    create = respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(
            201,
            json={
                "success": True,
                "data": {
                    "appointment_id": "ap1",
                    "pending_approval": False,
                    "appointment": {"status": "scheduled"},
                },
            },
        )
    )
    notify = respx.post(f"{GW}/notify-appointment").mock(return_value=ok({"whatsapp_sent": True}))
    upd = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    res = await rt.execute(
        "solicitar_cita",
        {
            "scheduled_at": FUTURE_MONDAY,
            "property_id": PROP_A,
            "notes": "Nombre: Ana Gómez, CC 123456",
            "duration_minutes": 30,
        },
    )
    assert res["success"]
    # la duración la impone la API (nodo Agendamiento); aquí ya no se pre-validan franjas.
    assert body_of(create)["lead_id"] == LEAD_ID and "duration_minutes" not in body_of(create)
    assert body_of(notify) == {"tenant_id": TENANT_ID, "appointment_id": "ap1"}
    assert body_of(upd)["status"] == "interested" and body_of(upd)["name"] == "Ana Gómez"
    assert "appointment_created" in rt.state.actions
    assert rt.state.appointments[-1]["id"] == "ap1"


@respx.mock
async def test_solicitar_cita_envia_el_nombre_del_cliente(gateway):
    create = respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(
            201,
            json={
                "success": True,
                "data": {"appointment_id": "ap1", "appointment": {"status": "scheduled"}},
            },
        )
    )
    respx.post(f"{GW}/notify-appointment").mock(return_value=ok({"whatsapp_sent": True}))
    upd = respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    res = await rt.execute(
        "solicitar_cita",
        {
            "scheduled_at": FUTURE_MONDAY,
            "property_id": PROP_A,
            "nombre_cliente": "  Andrés Pérez Morales ",
        },
    )
    assert res["success"]
    assert body_of(create)["client_name"] == "Andrés Pérez Morales"
    assert body_of(upd)["name"] == "Andrés Pérez Morales"


@respx.mock
async def test_solicitar_cita_pendiente_de_aprobacion(gateway):
    respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"appointment_id": "ap2", "pending_approval": True}}
        )
    )
    respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    rt = make_runtime(gateway)
    res = await rt.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY, "property_id": PROP_A})
    assert res["pending_owner_approval"] is True and "propietario" in res["message_for_client"]


@respx.mock
async def test_solicitar_cita_cupo_tomado_ofrece_alternativas_y_renueva_cupos(gateway):
    """Dos clientes al mismo cupo: el segundo recibe 409 SLOT_TAKEN con alternativas."""
    avail = respx.post(f"{GW}/get-free-slots").mock(return_value=free_slots())
    create = respx.post(f"{GW}/create-appointment").mock(return_value=slot_409())
    notify = respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    res = await rt.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY, "property_id": PROP_A})
    assert res["success"] is False and res["error_code"] == "SLOT_TAKEN"
    assert res["alternatives"] == FREE and create.call_count == 1
    assert "se acaba de ocupar" in res["message_for_client"]
    assert "lunes 7 de diciembre, 3:00 p. m." in res["message_for_client"]
    assert "Discúlpate en UNA sola frase" in res["note"]
    assert not notify.called and "appointment_created" not in rt.state.actions
    # Los cupos cambiaron: la siguiente consulta va otra vez a la API (sin la caché del turno).
    await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert avail.call_count == 2


@respx.mock
async def test_solicitar_cita_fuera_de_disponibilidad_trae_alternativas(gateway):
    respx.post(f"{GW}/create-appointment").mock(
        return_value=slot_409("SLOT_UNAVAILABLE", "closed_day")
    )
    rt = make_runtime(gateway)
    res = await rt.execute(
        "solicitar_cita", {"scheduled_at": FUTURE_TUESDAY, "property_id": PROP_A}
    )
    assert res["success"] is False and res["error_code"] == "SLOT_UNAVAILABLE"
    assert "festivo" in res["message_for_client"] and "lunes 7" in res["message_for_client"]


@respx.mock
async def test_solicitar_cita_409_conserva_slots(gateway):
    """Regresión del bug legado: `_edge` perdía available_slots del 409."""
    respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(
            409,
            json={
                "success": False,
                "requires_approval": True,
                "available_slots": SLOTS,
                "error": "El horario seleccionado está fuera de la disponibilidad del propietario",
            },
        )
    )
    notify = respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    res = await rt.execute(
        "solicitar_cita", {"scheduled_at": FUTURE_MONDAY}
    )  # sin propiedad: sin pre-validar
    assert res["success"] is False
    assert res["available_slots"] == SLOTS and res["status_code"] == 409
    assert "Lunes: 09:00 a 12:00" in res["message_for_client"]
    assert notify.call_count == 0 and "appointment_created" not in rt.state.actions


@respx.mock
async def test_solicitar_cita_deduplicada_no_notifica(gateway):
    respx.post(f"{GW}/create-appointment").mock(
        return_value=ok({"appointment_id": "ap1", "deduplicated": True})
    )
    notify = respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    res = await rt.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY})
    assert res["success"] and notify.call_count == 0 and rt.state.actions == []


@respx.mock
async def test_solicitar_cita_valida_formato_y_lead(gateway):
    create = respx.post(f"{GW}/create-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    assert (await rt.execute("solicitar_cita", {"scheduled_at": "mañana 4pm"}))["success"] is False
    rt2 = make_runtime(gateway, lead_id=None)
    assert (await rt2.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY}))[
        "success"
    ] is False
    assert create.call_count == 0


@respx.mock
async def test_fallo_de_notificacion_no_rompe_la_cita(gateway):
    respx.post(f"{GW}/create-appointment").mock(return_value=ok({"appointment_id": "ap1"}))
    respx.post(f"{GW}/notify-appointment").mock(
        return_value=httpx.Response(400, json={"success": False, "error": "x"})
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    res = await rt.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY})
    assert res["success"]


# ------------------------------------------------------------------ cancelar_cita


@respx.mock
async def test_cancelar_cita_usa_la_mas_proxima_del_contexto(gateway):
    cancel = respx.patch(f"{GW}/cancel-appointment").mock(
        return_value=ok({"appointment_id": "a1", "status": "cancelled"})
    )
    appts = [
        {"id": "a2", "scheduled_at": "2026-12-10T10:00:00-05:00", "status": "confirmed"},
        {"id": "a1", "scheduled_at": "2026-12-05T10:00:00-05:00", "status": "scheduled"},
        {"id": "a0", "scheduled_at": "2026-12-01T10:00:00-05:00", "status": "cancelled"},
    ]
    rt = make_runtime(gateway, appointments=appts)
    res = await rt.execute("cancelar_cita", {"motivo": "viaje"})
    assert res["success"] and res["appointment_id"] == "a1"
    assert body_of(cancel) == {
        "tenant_id": TENANT_ID,
        "appointment_id": "a1",
        "reason": "viaje",
        "cancelled_by": "client",
    }
    assert "appointment_cancelled" in rt.state.actions
    assert [a["id"] for a in rt.state.appointments] == ["a2", "a0"]


@respx.mock
async def test_cancelar_cita_por_id(gateway):
    cancel = respx.patch(f"{GW}/cancel-appointment").mock(return_value=ok({}))
    appts = [
        {"id": "a2", "scheduled_at": "2026-12-10T10:00:00-05:00", "status": "confirmed"},
        {"id": "a1", "scheduled_at": "2026-12-05T10:00:00-05:00", "status": "scheduled"},
    ]
    rt = make_runtime(gateway, appointments=appts)
    await rt.execute("cancelar_cita", {"appointment_id": "a2"})
    assert body_of(cancel)["appointment_id"] == "a2"


@respx.mock
async def test_cancelar_cita_consulta_la_api_si_el_contexto_esta_vacio(gateway):
    listing = respx.get(f"{GW}/get-appointments").mock(
        return_value=ok(
            {
                "appointments": [
                    {
                        "id": "z1",
                        "status": "pending_approval",
                        "scheduled_at": "2026-12-01T10:00:00Z",
                    }
                ]
            }
        )
    )
    cancel = respx.patch(f"{GW}/cancel-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway)
    res = await rt.execute("cancelar_cita", {})
    assert res["success"] and body_of(cancel)["appointment_id"] == "z1"
    assert listing.calls.last.request.url.params["lead_id"] == LEAD_ID


@respx.mock
async def test_cancelar_cita_sin_citas(gateway):
    respx.get(f"{GW}/get-appointments").mock(return_value=ok({"appointments": []}))
    rt = make_runtime(gateway)
    res = await rt.execute("cancelar_cita", {})
    assert res["success"] is False and "No hay citas activas" in res["error"]


@respx.mock
async def test_cancelar_cita_error_de_api(gateway):
    respx.patch(f"{GW}/cancel-appointment").mock(
        return_value=httpx.Response(409, json={"success": False, "error": "ya completada"})
    )
    rt = make_runtime(
        gateway, appointments=[{"id": "a1", "scheduled_at": "2026-12-05", "status": "scheduled"}]
    )
    res = await rt.execute("cancelar_cita", {})
    assert res["success"] is False and res["status_code"] == 409


# ------------------------------------------------------------------ enviar_media / varios


async def test_enviar_media_video_y_fotos(gateway):
    rt = make_runtime(gateway)
    rt.state.properties_seen[PROP_A] = prop(PROP_A, "Casa")
    assert (await rt.execute("enviar_media", {"property_id": PROP_A, "media_type": "video"}))[
        "success"
    ]
    assert (await rt.execute("enviar_media", {"property_id": PROP_A}))["success"]
    assert [(m.type, len(m.urls)) for m in rt.state.media_queue] == [("video", 1), ("image", 3)]
    # no duplica el mismo tipo
    await rt.execute("enviar_media", {"property_id": PROP_A})
    assert len(rt.state.media_queue) == 2


async def test_enviar_media_propiedad_desconocida_o_sin_media(gateway):
    rt = make_runtime(gateway)
    assert (await rt.execute("enviar_media", {"property_id": "nope"}))["success"] is False
    rt.state.properties_seen[PROP_A] = {**prop(PROP_A, "Casa"), "videos": []}
    assert (await rt.execute("enviar_media", {"property_id": PROP_A, "media_type": "video"}))[
        "success"
    ] is False


async def test_tool_desconocida_y_argumentos_invalidos(gateway):
    rt = make_runtime(gateway)
    assert (await rt.execute("hackear", {}))["success"] is False
    res = await rt.execute("consultar_disponibilidad", {"cosa": 1})
    assert res["success"] is False and "Argumentos inválidos" in res["error"]
    assert rt.state.total_calls() == 2 and rt.state.trace[0].success is False


@respx.mock
async def test_excepcion_en_tool_no_tumba_el_turno(gateway):
    respx.post(f"{GW}/get-free-slots").mock(side_effect=RuntimeError("inesperado"))
    rt = make_runtime(gateway)
    res = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert res["success"] is False and "RuntimeError" in res["error"]


# ------------------------------------------------- Propiedades no disponibles


def not_available_409():
    return httpx.Response(
        409,
        json={
            "success": False,
            "error": {
                "code": "PROPERTY_NOT_AVAILABLE",
                "message": "La propiedad ya no está disponible",
            },
        },
    )


@respx.mock
async def test_no_agenda_ni_consulta_propiedad_no_disponible_del_contexto(gateway):
    avail = respx.post(f"{GW}/get-free-slots").mock(return_value=ok({}))
    create = respx.post(f"{GW}/create-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway, unavailable_property_ids={PROP_A})

    cita = await rt.execute(
        "solicitar_cita", {"scheduled_at": FUTURE_MONDAY, "property_id": PROP_A}
    )
    disp = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    media = await rt.execute("enviar_media", {"property_id": PROP_A})

    for res in (cita, disp, media):
        assert res["success"] is False
        assert res["error_code"] == "PROPERTY_NOT_AVAILABLE"
        assert "ya no está disponible" in res["error"]
    assert not avail.called and not create.called
    assert rt.state.appointments == [] and rt.state.media_queue == []


@respx.mock
async def test_409_de_la_api_marca_no_disponible_para_el_resto_del_turno(gateway):
    avail = respx.post(f"{GW}/get-free-slots").mock(return_value=not_available_409())
    create = respx.post(f"{GW}/create-appointment").mock(return_value=not_available_409())
    rt = make_runtime(gateway)
    rt.state.properties_seen[PROP_A] = prop(PROP_A, "Casa Norte")

    res = await rt.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY, "property_id": PROP_A})
    assert res["success"] is False and res["error_code"] == "PROPERTY_NOT_AVAILABLE"
    assert create.call_count == 1 and not avail.called  # la API valida al agendar
    assert rt.state.is_unavailable(PROP_A)
    # Ya no se le arma el álbum ni se vuelve a llamar a la API en este turno.
    assert not rt.auto_queue_album(PROP_A)
    again = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert again["error_code"] == "PROPERTY_NOT_AVAILABLE" and not avail.called


@respx.mock
async def test_409_en_create_appointment_se_entrega_al_modelo(gateway):
    create = respx.post(f"{GW}/create-appointment").mock(return_value=not_available_409())
    notify = respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway)

    res = await rt.execute("solicitar_cita", {"scheduled_at": FUTURE_MONDAY, "property_id": PROP_B})
    assert create.called and not notify.called
    assert res["error_code"] == "PROPERTY_NOT_AVAILABLE" and res["property_available"] is False
    assert "appointment_created" not in rt.state.actions


@respx.mock
async def test_si_la_busqueda_de_este_turno_la_trae_activa_manda_el_dato_fresco(gateway):
    respx.post(f"{GW}/search-properties").mock(return_value=search_ok(prop(PROP_A, "Casa Norte")))
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    rt = make_runtime(gateway, unavailable_property_ids={PROP_A})
    await rt.execute("buscar_propiedades", {})
    assert not rt.state.is_unavailable(PROP_A)
    res = await rt.execute("enviar_media", {"property_id": PROP_A})
    assert res["success"] is True


def test_compact_property_ubicacion_aproximada_sin_direccion():
    """La API manda address=None con ubicación aproximada; el modelo ve solo zona/ciudad."""
    from tools.runtime import compact_property

    c = compact_property(
        {**prop(PROP_A, "Apto"), "address": None, "location_precision": "approximate"}
    )
    assert c["address"] == ""
    assert c["location_precision"] == "approximate"
    exact = compact_property(
        {**prop(PROP_A, "Apto"), "address": "Cra 1 # 2-3", "location_precision": "exact"}
    )
    assert exact["address"] == "Cra 1 # 2-3"
    assert exact["location_precision"] == "exact"
