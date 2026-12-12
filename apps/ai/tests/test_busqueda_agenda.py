"""Búsqueda por número o texto y verificación de UNA hora."""

import datetime as dt
import json

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, PROP_A, PROP_B, TENANT_ID, make_payload, prop

from agent.assistant import resolve
from agent.prompts import build_system_instruction
from tools.declarations import DECLARATIONS
from tools.runtime import ToolRuntime, compact_property
from tools.state import RunState

NOW = dt.datetime(2026, 11, 24, 15, 0, tzinfo=dt.UTC)  # martes 10:00 en Bogotá
WED_10 = "2026-12-09T10:00:00-05:00"
LABEL_10 = "miércoles 9 de diciembre, 10:00 a. m."
ALTS = [
    {"start": "2026-12-09T11:00:00-05:00", "label": "miércoles 9 de diciembre, 11:00 a. m."},
    {"start": "2026-12-09T14:00:00-05:00", "label": "miércoles 9 de diciembre, 2:00 p. m."},
]


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def body_of(route) -> dict:
    return json.loads(route.calls.last.request.content)


def runtime(gateway) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID)
    return ToolRuntime(gateway, state, max_properties=3)


def _decl(name: str) -> dict:
    return next(d for d in DECLARATIONS if d["name"] == name)


# ----------------------------------------------------------------- declaraciones


def test_declaraciones_texto_y_hora():
    assert "texto" in _decl("buscar_propiedades")["parameters"]["properties"]
    assert "305" in _decl("ver_propiedad")["parameters"]["properties"]["codigo"]["description"]
    hora = _decl("consultar_disponibilidad")["parameters"]["properties"]["hora"]
    assert "AAAA-MM-DDTHH:MM" in hora["description"]


# ---------------------------------------------------------------------- búsqueda


@respx.mock
async def test_buscar_con_texto_lo_manda_como_filtro(gateway):
    route = respx.post(f"{GW}/search-properties").mock(
        return_value=ok({"properties": [prop(PROP_A, "Apartamento 305 Reserva")], "total": 1})
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    rt = runtime(gateway)
    res = await rt.execute("buscar_propiedades", {"texto": "  Reserva del Molino  "})
    assert res["success"]
    assert body_of(route)["filters"] == {"text": "Reserva del Molino"}


@respx.mock
async def test_texto_es_lo_ultimo_que_se_amplia(gateway):
    calls: list[dict] = []

    def answer(request):
        filters = json.loads(request.content).get("filters") or {}
        calls.append(filters)
        found = "text" in filters and "bedrooms_min" not in filters
        props = [prop(PROP_A, "Apartamento 305")] if found else []
        return ok({"properties": props, "total": len(props)})

    respx.post(f"{GW}/search-properties").mock(side_effect=answer)
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    rt = runtime(gateway)
    res = await rt.execute("buscar_propiedades", {"texto": "305", "bedrooms_min": 3})
    # Se suelta primero lo demás y el número se conserva: «el 305 de 3 habitaciones» → el 305.
    assert calls[-1] == {"text": "305"}
    assert res["data"]["properties"][0]["id"] == PROP_A
    assert "habitaciones" in res["data"]["note"]


def test_listado_trae_amenidades_y_parqueaderos():
    p = compact_property(prop(PROP_A, "A", amenities=["Balcón", *"abcdefghij"], parking_spots=2))
    assert p["amenities"][:1] == ["Balcón"] and len(p["amenities"]) == 8
    assert p["parking_spots"] == 2
    assert "amenities" not in compact_property(prop(PROP_B, "B"))


@respx.mock
async def test_ver_propiedad_con_varias_coincidencias_pide_elegir(gateway):
    route = respx.post(f"{GW}/get-property").mock(
        return_value=ok(
            {
                "property": None,
                "matches": [
                    {"id": PROP_A, "title": "Apartamento 305 Reserva del Molino", "price": 1},
                    {"id": PROP_B, "title": "Apartamento 406 Reserva del Molino", "price": 2},
                ],
                "total": 2,
            }
        )
    )
    rt = runtime(gateway)
    res = await rt.execute("ver_propiedad", {"codigo": "Reserva del Molino"})
    assert body_of(route)["property_code"] == "Reserva del Molino"
    assert res["success"] and len(res["data"]["matches"]) == 2
    assert "cuál" in res["data"]["note"]


# ---------------------------------------------------------------------- agenda


def _slots(requested, slots=None):
    data = {"timezone": "America/Bogota", "duration_minutes": 60, "requires_approval": False}
    data["requested"] = requested
    if slots is not None:
        data["slots"] = slots
    return ok(data)


@respx.mock
async def test_hora_libre_se_verifica_y_se_puede_agendar(gateway):
    route = respx.post(f"{GW}/get-free-slots").mock(
        return_value=_slots({"start": WED_10, "label": LABEL_10, "available": True})
    )
    rt = runtime(gateway)
    res = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A, "hora": WED_10})
    assert body_of(route)["at"] == WED_10
    assert res["success"] and "Sí hay cupo" in res["message_for_client"]
    assert WED_10 in res["note"] and "solicitar_cita" in res["note"]
    assert rt.state.offered_slots[WED_10] == LABEL_10


@respx.mock
async def test_hora_ocupada_ofrece_las_alternativas(gateway):
    respx.post(f"{GW}/get-free-slots").mock(
        return_value=_slots(
            {
                "start": WED_10,
                "label": LABEL_10,
                "available": False,
                "reason": "slot_taken",
                "message": "Ese horario ya está ocupado",
                "alternatives": ALTS,
            }
        )
    )
    rt = runtime(gateway)
    res = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A, "hora": WED_10})
    assert "Ese horario ya está ocupado" in res["message_for_client"]
    assert "11:00 a. m." in res["message_for_client"]
    assert set(rt.state.offered_slots) == {a["start"] for a in ALTS}


@respx.mock
async def test_formatos_de_hora(gateway):
    route = respx.post(f"{GW}/get-free-slots").mock(
        return_value=_slots({"start": WED_10, "label": LABEL_10, "available": True})
    )
    rt = runtime(gateway)
    await rt.execute(
        "consultar_disponibilidad", {"property_id": PROP_A, "hora": "10:00", "desde": "2026-12-09"}
    )
    assert body_of(route)["at"] == "2026-12-09T10:00"
    await rt.execute("consultar_disponibilidad", {"property_id": PROP_A, "hora": "2026-12-09 3pm"})
    assert route.call_count == 1  # formato inválido: no llama a la API
    bad = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A, "hora": "mañana"})
    assert bad["success"] is False and "AAAA-MM-DDTHH:MM" in bad["error"]


@respx.mock
async def test_la_muestra_de_cupos_no_es_la_unica_hora_libre(gateway):
    respx.post(f"{GW}/get-free-slots").mock(return_value=_slots(None, ALTS))
    rt = runtime(gateway)
    res = await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    assert "hora=" in res["message_for_client"]  # otra hora → se verifica, no se da por ocupada


# ------------------------------------------------------------------------ prompt


def _prompt() -> str:
    assistant = resolve(
        tenant_name="Inmobiliaria Demo",
        timezone="America/Bogota",
        bot_prompt=None,
        catalog_url="https://app.test/p/demo/propiedades",
        block=make_payload(assistant_config={"nodes": {}}).assistant_config,
        profile=None,
    )
    return build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        assistant=assistant,
    )


def test_prompt_verifica_la_hora_pedida_y_busca_por_numero():
    p = _prompt()
    assert "consultar_disponibilidad(property_id, hora=" in p
    assert "ofreces SOLO esos" not in p
    assert "buscar_propiedades(texto=" in p and "«el 305»" in p
