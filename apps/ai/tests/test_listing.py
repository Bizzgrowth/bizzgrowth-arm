"""Listado en UN mensaje, fotos con tope, lista guardada para «el primero» y búsqueda que
ofrece lo que sí hay (falla grave observada con tarjetas separadas y fotos de más)."""

import datetime as dt
import json

import httpx
import pytest
import respx
from conftest import (
    GW,
    LEAD_ID,
    PROP_A,
    PROP_B,
    TENANT_ID,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)

from agent.assistant import resolve_payload
from agent.assistant.timefmt import greeting_for
from agent.engine import run_agent
from agent.engine.context import _build_state, _shown_context_text
from app.schemas import MessageIn
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.state import RunState

PROP_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def search_ok(*props, total=None, catalog="https://app.test/p/demo?operationType=sale"):
    return ok(
        {
            "properties": list(props),
            "total": total if total is not None else len(props),
            "catalog_url": catalog,
        }
    )


def side_mocks():
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))


def runtime(gateway, **kw) -> ToolRuntime:
    caps = {k: kw.pop(k) for k in ("list_max", "media_per_property", "media_per_turn") if k in kw}
    return ToolRuntime(gateway, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID, **kw), **caps)


async def _no_sleep(_: float) -> None:
    return None


async def run(llm, payload):
    turn = "turno-firmado"
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID, sleep=_no_sleep, turn_token=turn)
    try:
        return await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()


# ------------------------------------------------------------------------ búsqueda


@respx.mock
async def test_busqueda_pide_list_max_y_trae_total_catalogo_y_destacados(gateway):
    side_mocks()
    route = respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "A", is_featured=True), prop(PROP_B, "B"), total=14)
    )
    res = await runtime(gateway, list_max=7).execute("buscar_propiedades", {"zone": "Norte"})
    data = res["data"]
    # pide al menos 10 (para el resumen), nunca todo el catálogo.
    assert json.loads(route.calls.last.request.content)["limit"] == 10
    assert data["total"] == 14 and data["more_in_catalog"] == 12 and data["shown"] == 2
    assert data["catalog_url"].startswith("https://app.test/p/demo")
    assert data["properties"][0]["is_featured"] is True


@respx.mock
async def test_resumen_del_inventario_y_lista_recortada_a_list_max(gateway):
    side_mocks()
    ids = [f"{i}{i}{i}{i}{i}{i}{i}{i}-0000-4000-8000-00000000000{i}" for i in range(1, 6)]
    casas = [
        prop(pid, f"Apto {i}", f"R{i}", bedrooms=2 + i % 2, price=300_000_000 + i * 10_000_000)
        for i, pid in enumerate(ids)
    ]
    respx.post(f"{GW}/search-properties").mock(return_value=search_ok(*casas, total=5))
    res = await runtime(gateway, list_max=2).execute("buscar_propiedades", {"city": "Bogotá"})
    data = res["data"]
    assert len(data["properties"]) == 2  # al modelo solo le llega lo que puede listar
    r = data["resumen"]
    assert r["total"] == 5 and r["habitaciones"] == [2, 3]
    assert r["precio"] == [300_000_000, 340_000_000] and "parcial" not in r


@respx.mock
async def test_sin_resumen_con_pocas_opciones(gateway):
    side_mocks()
    respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "A"), prop(PROP_B, "B"))
    )
    res = await runtime(gateway).execute("buscar_propiedades", {"city": "Bogotá"})
    assert "resumen" not in res["data"]


@respx.mock
async def test_sin_nada_en_arriendo_ofrece_lo_que_si_hay_una_sola_vez(gateway):
    side_mocks()
    calls: list[dict] = []

    def handler(request):
        f = json.loads(request.content).get("filters") or {}
        calls.append(f)
        if f.get("operation_type") == "rent":
            return search_ok()
        venta = [
            prop(p, f"Mirador del Parque {i}", f"MP{i}")
            for i, p in enumerate((PROP_A, PROP_B, PROP_C))
        ]
        return search_ok(*venta)

    respx.post(f"{GW}/search-properties").mock(side_effect=handler)
    rt = runtime(gateway)
    res = await rt.execute("buscar_propiedades", {"operation_type": "rent", "city": "Bogotá"})
    data = res["data"]
    assert data["no_exact_match"] is True and len(data["properties"]) == 3
    assert "No hay nada en arriendo" in data["note"] and "No prometas avisarle" in data["note"]
    assert calls[-1] == {}  # una búsqueda del inventario real, al final
    # Otra búsqueda en el mismo turno se rechaza (ya se amplió): no más rondas del modelo.
    again = await rt.execute("buscar_propiedades", {"operation_type": "sale", "city": "Bogotá"})
    assert again["success"] is False and "Ya buscaste" in again["error"]
    assert len(calls) == 3


@respx.mock
async def test_tope_de_dos_busquedas_por_turno(gateway):
    side_mocks()
    respx.post(f"{GW}/search-properties").mock(return_value=search_ok(prop(PROP_A, "A")))
    rt = runtime(gateway)
    assert (await rt.execute("buscar_propiedades", {"zone": "a"}))["success"]
    assert (await rt.execute("buscar_propiedades", {"zone": "b"}))["success"]
    third = await rt.execute("buscar_propiedades", {"zone": "c"})
    assert third["success"] is False and "Ya buscaste" in third["error"]


@respx.mock
async def test_la_misma_lista_reciente_se_marca_ya_mostrada(gateway):
    side_mocks()
    respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(prop(PROP_A, "A"), prop(PROP_B, "B"))
    )
    rt = runtime(gateway, shown_list={"ids": [PROP_A, PROP_B, PROP_C]})
    res = await rt.execute("buscar_propiedades", {"operation_type": "sale"})
    assert res["data"]["already_shown"] is True and "NO la vuelvas a enviar" in res["data"]["note"]


@respx.mock
async def test_precio_oculto_se_lista(gateway):
    side_mocks()
    oculto = {**prop(PROP_A, "Oculto"), "price": None, "rent_price": None}
    respx.post(f"{GW}/search-properties").mock(return_value=search_ok(oculto))
    res = await runtime(gateway).execute("buscar_propiedades", {})
    assert [p["id"] for p in res["data"]["properties"]] == [PROP_A]


# --------------------------------------------------------------------------- fotos


def test_topes_de_fotos_por_propiedad_y_por_turno(gateway):
    rt = runtime(gateway, media_per_property=3, media_per_turn=5)
    for pid in (PROP_A, PROP_B, PROP_C):
        rt.state.properties_seen[pid] = prop(pid, pid[:4], images=10)
    assert [rt.auto_queue_album(p) for p in (PROP_A, PROP_B, PROP_C)] == [True, True, False]
    assert [len(m.urls) for m in rt.state.media_queue] == [3, 2]


async def test_enviar_media_sin_cupo_comparte_el_enlace(gateway):
    rt = runtime(gateway, media_per_property=0)
    rt.state.properties_seen[PROP_A] = prop(PROP_A, "A")
    res = await rt.execute("enviar_media", {"property_id": PROP_A})
    assert res["success"] is False and "enlace" in res["error"] and rt.state.media_queue == []


# --------------------------------------------------------------- turno completo


LISTA = (
    "Estos tenemos en venta:\n1. *Casa Norte* — $450.000.000 · Chapinero\n"
    "2. *Apto Sur* — $450.000.000 · Chapinero\nVer todas 👉 https://app.test/p/demo\n"
    "¿Cuál te llama la atención? Dime el número 😊"
)


@respx.mock
async def test_el_listado_va_sin_fotos_y_guarda_la_lista_en_orden():
    side_mocks()
    respx.post(f"{GW}/search-properties").mock(
        return_value=search_ok(
            prop(PROP_B, "Apto Sur", "R2"), prop(PROP_A, "Casa Norte", "R1"), total=9
        )
    )
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {"operation_type": "sale"})), text_resp(LISTA)
    )
    out = await run(llm, make_payload(inbound={"text": "me interesa, ¿qué hay?"}))
    assert out.media == [] and out.reply_text == LISTA
    shown = out.context_update.shown_list
    assert shown.ids == [PROP_A, PROP_B]  # el orden del texto, no el de la búsqueda
    assert shown.total == 9 and shown.catalog_url.startswith("https://app.test/p/demo")
    assert shown.at.startswith("2026-11-06T10:00")


@respx.mock
async def test_el_segundo_trae_la_ficha_con_fotos_y_conserva_la_lista():
    ficha = {**prop(PROP_B, "Apto Sur", "R2", images=8), "status": "active", "total_area": 73}
    respx.post(f"{GW}/get-property").mock(return_value=ok({"property": ficha}))
    previa = {"ids": [PROP_A, PROP_B], "at": "2026-11-06T09:55:00-05:00", "total": 9}
    payload = make_payload(
        inbound={"text": "el segundo"},
        context={
            "shown_list": previa,
            "shown_property_ids": [PROP_A, PROP_B],
            "shown_properties": [
                {"id": PROP_A, "title": "Casa Norte", "price": 450_000_000, "total_area": 120},
                {"id": PROP_B, "title": "Apto Sur", "price": 300_000_000, "total_area": 73},
            ],
            "media_sent": [],
        },
    )
    llm = ScriptedLLM(
        call_resp(("ver_propiedad", {"property_id": PROP_B})),
        text_resp("🏠 *Apto Sur*\n💰 $300.000.000 COP\n📐 73 m²\n¿Lo vamos a ver?"),
    )
    out = await run(llm, payload)
    system = llm.calls[0]["config"].system_instruction
    assert "Última lista numerada que le mostraste hace 5 min" in system
    assert f"2. Apto Sur · $300.000.000 · 73 m² [id: {PROP_B}]" in system
    assert [(m.property_id, len(m.urls)) for m in out.media] == [(PROP_B, 3)]
    assert out.context_update.shown_list.ids == [PROP_A, PROP_B]  # la lista sigue vigente


# --------------------------------------------------------- saludo y no repetirse


@pytest.mark.parametrize(
    ("hora", "saludo"),
    [
        ("2026-11-28T22:50:00+00:00", "buenas tardes"),
        ("2026-11-28T13:00:00+00:00", "buenos días"),
        ("2026-11-29T01:30:00+00:00", "buenas noches"),
    ],
)
def test_saludo_por_hora_local_aunque_la_hora_llegue_en_utc(hora, saludo):
    assert greeting_for(dt.datetime.fromisoformat(hora), "America/Bogota") == saludo


async def test_el_prompt_pide_el_saludo_de_la_hora_local():
    llm = ScriptedLLM(text_resp("¡Hola, buenas tardes! ¿En qué te ayudo?"))
    await run(llm, make_payload(inbound={"text": "Hola"}, now="2026-11-28T22:50:00Z"))
    assert "Si saludas, di «buenas tardes»" in llm.calls[0]["config"].system_instruction


def test_no_repetir_la_pregunta_ni_el_te_aviso():
    payload = make_payload(
        conversation={
            "id": None,
            "messages": [
                MessageIn(
                    role="assistant",
                    content="No tengo en arriendo, te aviso apenas entre algo. ¿Qué zona y presupuesto manejas?",
                ),
                MessageIn(role="user", content="bogota"),
            ],
        }
    )
    text = _shown_context_text(_build_state(payload))
    assert "«¿Qué zona y presupuesto manejas?»" in text and "NO repitas" in text
    assert "Ya le dijiste que le avisas" in text


# ---------------------------------------------------------------- configuración


def test_nodo_busqueda_v2_y_bloque_v1_de_una_api_vieja():
    v2 = resolve_payload(
        make_payload(
            assistant_config={
                "schema_version": 2,
                "nodes": {"search": {"list_max": 4, "media_per_property": 2, "media_per_turn": 4}},
            }
        )
    )
    assert (v2.search.list_max, v2.search.media_per_property, v2.search.media_per_turn) == (4, 2, 4)
    assert v2.search.auto_album is False and not v2.warnings
    v1 = resolve_payload(make_payload(assistant_config={"schema_version": 1, "nodes": {}}))
    assert v1.search.list_max == 10 and not v1.warnings
    rt = ToolRuntime.for_assistant(None, RunState(tenant_id=TENANT_ID), v2)  # type: ignore[arg-type]
    assert (rt.list_max, rt.media_per_property, rt.media_per_turn) == (4, 2, 4)
