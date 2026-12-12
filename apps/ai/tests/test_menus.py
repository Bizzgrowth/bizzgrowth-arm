"""Menús de opciones de la IA de clientes: esquema (`menus` / `quick_replies`), la
herramienta `ofrecer_opciones` (solo casos encendidos, solo cupos REALES de la agenda), el menú
final del turno (horarios, listado, ficha con lo que no aplica omitido), la sección del prompt y
la herramienta declarada solo cuando la inmobiliaria los usa."""

import datetime as dt

import httpx
import respx
from conftest import (
    BASE,
    GW,
    LEAD_ID,
    PROP_A,
    TENANT_ID,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)

from agent.assistant.sections.menus import menus_section
from agent.engine import run_agent
from agent.engine.output import empty_output
from app.menus_schemas import MenusIn
from tools.declarations import build_tool
from tools.gateway import GatewayClient
from tools.menu_declaration import MENU_TOOL
from tools.runtime import ToolRuntime
from tools.runtime.menus import quick_replies_out, slot_title
from tools.state import RunState

MENUS = {
    "enabled": True,
    "cases": {
        "after_property": {
            "enabled": True,
            "options": [
                {"action": "schedule_visit", "title": "Agendar visita"},
                {"action": "more_photos", "title": "Ver más fotos"},
                {"action": "see_video", "title": "Ver el video"},
                {"action": "talk_to_advisor", "title": "Hablar con un asesor"},
            ],
        },
        "closing": {"enabled": False, "options": []},
        "after_listing": {"enabled": True, "max_options": 10},
        "offer_slots": {"enabled": True, "max_options": 3},
    },
}
SLOTS = [
    {"start": "2026-12-09T09:00:00-05:00", "label": "miércoles, 9 de diciembre, 9:00 a. m."},
    {"start": "2026-12-09T15:30:00-05:00", "label": "miércoles, 9 de diciembre, 3:30 p. m."},
    {"start": "2026-12-10T10:00:00-05:00", "label": "jueves, 10 de diciembre, 10:00 a. m."},
    {"start": "2026-12-11T10:00:00-05:00", "label": "viernes, 11 de diciembre, 10:00 a. m."},
]
PROP_B = "22222222-2222-4222-8222-222222222222"


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def runtime(gw, menus=MENUS) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID)
    state.menus = MenusIn.model_validate(menus) if menus else None
    return ToolRuntime(gw, state)


async def _no_sleep(_: float) -> None:
    return None


# ------------------------------------------------------------------ esquema


def test_menus_ilegibles_no_tumban_el_turno():
    p = make_payload(menus={"enabled": True, "cases": {"offer_slots": {"max_options": 99}}})
    assert p.menus is None
    assert any("menus ilegible" in w for w in p.input_warnings)
    assert make_payload().menus is None


def test_salida_sin_menu_por_defecto():
    assert empty_output(make_payload(), "m", "bot_paused").quick_replies is None


# ------------------------------------------------------------------ herramienta


async def test_apagados_o_caso_desconocido_no_hacen_nada(gateway):
    rt = runtime(gateway, menus={"enabled": False})
    res = await rt.execute(MENU_TOOL, {"caso": "despues_de_inmueble"})
    assert res["success"] is False and rt.state.quick_replies is None
    rt = runtime(gateway)
    assert (await rt.execute(MENU_TOOL, {"caso": "pagar"}))["success"] is False
    # `cierre` está apagado en la inmobiliaria.
    assert (await rt.execute(MENU_TOOL, {"caso": "cierre"}))["success"] is False
    assert rt.state.quick_replies is None


async def test_despues_de_inmueble_queda_pedido(gateway):
    rt = runtime(gateway)
    res = await rt.execute(MENU_TOOL, {"caso": "despues_de_inmueble"})
    # (P1): el menú complementa; la respuesta va completa en el texto.
    assert res["success"] is True and "solo la complementa" in res["note"]
    assert "no enumeres" not in res["note"]
    assert rt.state.quick_replies == {"menu": "after_property"}
    assert "menu_offered" in rt.state.actions


@respx.mock
async def test_horarios_solo_con_cupos_reales_y_hasta_el_maximo(gateway):
    respx.post(f"{GW}/get-free-slots").mock(return_value=ok({"slots": SLOTS}))
    rt = runtime(gateway)
    # Sin consultar la agenda: horas inventadas → no.
    res = await rt.execute(
        MENU_TOOL, {"caso": "horarios", "horarios": ["2026-12-09T09:00:00-05:00", "x"]}
    )
    assert res["success"] is False and "no inventes" in res["error"]
    await rt.execute("consultar_disponibilidad", {"property_id": PROP_A})
    res = await rt.execute(
        MENU_TOOL,
        {
            "caso": "horarios",
            "horarios": [s["start"] for s in SLOTS] + ["2026-12-31T10:00:00-05:00"],
        },
    )
    assert res["success"] is True
    out = quick_replies_out(rt.state, [])
    assert out is not None and out.menu == "offer_slots"
    # Máximo de la inmobiliaria (3) y solo los reales.
    assert [o.id for o in out.options] == [f"menu:slot:{s['start']}" for s in SLOTS[:3]]
    assert out.options[0].title == "Mié 9 dic, 9:00 am"
    assert out.options[1].title == "Mié 9 dic, 3:30 pm"
    assert out.options[0].description == SLOTS[0]["label"]
    assert all(len(o.title) <= 20 for o in out.options)


def test_titulo_de_cupo_cabe_en_un_boton():
    assert slot_title("2026-12-13T12:00:00-05:00") == "Dom 13 dic, 12:00 pm"
    assert len(slot_title("2026-12-31T11:45:00-05:00")) <= 20


# ------------------------------------------------------------------ menú final


def test_listado_arma_una_opcion_por_inmueble_mostrado():
    state = RunState(tenant_id=TENANT_ID)
    state.menus = MenusIn.model_validate(MENUS)
    state.properties_seen = {
        PROP_A: prop(PROP_A, "Apartamento 302", bedrooms=3, total_area=73),
        PROP_B: prop(PROP_B, "Apartamento 505"),
    }
    state.quick_replies = {"menu": "after_listing"}
    out = quick_replies_out(state, [PROP_A, PROP_B])
    assert out is not None
    assert [o.id for o in out.options] == [f"menu:prop:{PROP_A}", f"menu:prop:{PROP_B}"]
    assert out.options[0].title == "Apartamento 302"
    assert out.options[0].description == "Chapinero · 3 hab · 73 m²"
    # Un solo inmueble no es un listado.
    assert quick_replies_out(state, [PROP_A]) is None


def test_ficha_omite_lo_que_no_aplica():
    state = RunState(tenant_id=TENANT_ID)
    state.menus = MenusIn.model_validate(MENUS)
    state.properties_seen = {PROP_A: prop(PROP_A, "Apto 302", images=2, videos=[])}
    state.media_sent = {f"{PROP_A}:i:a", f"{PROP_A}:i:b"}
    state.quick_replies = {"menu": "after_property"}
    out = quick_replies_out(state, [PROP_A])
    assert out is not None and out.menu == "after_property"
    assert set(out.omit) == {"see_video", "more_photos"}
    assert out.options == []


# ------------------------------------------------------------------ prompt y declaración


def test_seccion_del_prompt_solo_con_lo_encendido():
    text = menus_section(MenusIn.model_validate(MENUS))
    assert "despues_de_inmueble" in text and "Agendar visita · Ver más fotos" in text
    assert "horarios" in text and "'cierre'" not in text
    assert menus_section(MenusIn.model_validate({"enabled": False})) == ""
    assert menus_section(None) == ""


def test_la_herramienta_solo_se_declara_si_la_piden():
    names = lambda tool: {d.name for d in tool.function_declarations}  # noqa: E731
    assert MENU_TOOL not in names(build_tool(None))
    assert MENU_TOOL not in names(build_tool(["buscar_propiedades"]))
    assert MENU_TOOL in names(build_tool(["buscar_propiedades", MENU_TOOL]))


# ------------------------------------------------------------------ turno completo


@respx.mock
async def test_turno_con_horarios_devuelve_el_menu():
    respx.post(f"{GW}/get-free-slots").mock(return_value=ok({"slots": SLOTS}))
    llm = ScriptedLLM(
        call_resp(("consultar_disponibilidad", {"property_id": PROP_A})),
        call_resp(
            (MENU_TOOL, {"caso": "horarios", "horarios": [SLOTS[0]["start"], SLOTS[2]["start"]]})
        ),
        text_resp("Tengo estos cupos libres para visitar el 302."),
    )
    payload = make_payload(
        menus=MENUS,
        inbound={"text": "¿qué horarios tienen para el 302?", "media_descriptions": []},
        now=dt.datetime(2026, 12, 5, 15, 0, tzinfo=dt.UTC),
    )
    gw = GatewayClient(BASE, "svc-key", TENANT_ID, sleep=_no_sleep)
    try:
        out = await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()
    assert out.reply_text.startswith("Tengo estos cupos")
    assert out.quick_replies is not None and out.quick_replies.menu == "offer_slots"
    assert [o.id for o in out.quick_replies.options] == [
        f"menu:slot:{SLOTS[0]['start']}",
        f"menu:slot:{SLOTS[2]['start']}",
    ]
    tools = {d.name for t in llm.calls[0]["config"].tools for d in t.function_declarations}
    assert MENU_TOOL in tools
    assert "MENÚS DE OPCIONES" in str(llm.calls[0]["config"].system_instruction)


async def test_sin_menus_no_se_declara_ni_se_menciona():
    llm = ScriptedLLM(text_resp("Hola, ¿en qué te ayudo?"))
    gw = GatewayClient(BASE, "svc-key", TENANT_ID, sleep=_no_sleep)
    try:
        out = await run_agent(make_payload(), settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()
    assert out.quick_replies is None
    tools = {d.name for t in llm.calls[0]["config"].tools for d in t.function_declarations}
    assert MENU_TOOL not in tools
    assert "MENÚS DE OPCIONES" not in str(llm.calls[0]["config"].system_instruction)
