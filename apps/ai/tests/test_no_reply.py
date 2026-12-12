"""El Empleado IA decide que un turno no necesita respuesta (`sin_respuesta`), sin pausar ni
escalar: el turno sale vacío con `skipped_reason="no_reply"` y el motivo, y no es contingencia."""

import datetime as dt

import httpx
import pytest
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

from agent.assistant import resolve_payload
from agent.assistant.core import NO_ANSWER_HEADING
from agent.engine import FALLBACK_DOWN, FALLBACK_EMPTY, run_agent
from agent.filters import looks_like_code
from agent.prompts import build_system_instruction
from tools.declarations import DECLARATIONS
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.state import RunState

NO_REPLY = ("sin_respuesta", {"motivo": "Agradeció y se despidió; nada pendiente"})
NOW = dt.datetime(2026, 11, 6, 15, 0, tzinfo=dt.UTC)
TURN = "turno-firmado"  # noqa: S105 — credencial ficticia del turno


async def _no_sleep(_: float) -> None:
    return None


async def run(llm, payload):
    gw = GatewayClient(BASE, "svc-key", TENANT_ID, sleep=_no_sleep, turn_token=TURN)
    try:
        return await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()


def runtime(gw) -> ToolRuntime:
    return ToolRuntime(gw, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID))


def prompt_of(block=None) -> str:
    a = resolve_payload(make_payload(assistant_config=block))
    return build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        assistant=a,
    )


# ------------------------------------------------------------------ herramienta


async def test_marca_el_turno_sin_llamar_a_la_api(gateway):
    rt = runtime(gateway)
    res = await rt.execute(*NO_REPLY)
    assert res["success"] is True and "no le escribes nada" in res["note"]
    assert rt.state.no_reply == {"reason": "Agradeció y se despidió; nada pendiente"}
    assert rt.state.agent_paused is None and rt.state.escalated is False
    assert "no_reply" in rt.state.actions


@pytest.mark.parametrize("motivo", ["", "  ", "ok"])
async def test_sin_motivo_no_vale(gateway, motivo):
    rt = runtime(gateway)
    res = await rt.execute("sin_respuesta", {"motivo": motivo})
    assert res["success"] is False and rt.state.no_reply is None


async def test_motivo_recortado_a_300(gateway):
    rt = runtime(gateway)
    await rt.execute("sin_respuesta", {"motivo": "x " * 400})
    assert rt.state.no_reply is not None and len(rt.state.no_reply["reason"]) <= 300


@respx.mock
async def test_tras_hacer_algo_que_el_cliente_debe_saber_no_vale(gateway):
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"id": "e1"}})
    )
    rt = runtime(gateway)
    await rt.execute("crear_escalacion", {"reason": "user_request"})
    res = await rt.execute(*NO_REPLY)
    assert res["success"] is False and "contéstale" in res["error"]
    assert rt.state.no_reply is None


async def test_leer_el_historial_antes_si_vale(gateway):
    rt = runtime(gateway)
    await rt.execute("consultar_historial", {"texto": "gracias"})
    res = await rt.execute(*NO_REPLY)
    assert res["success"] is True and rt.state.no_reply is not None


# ------------------------------------------------------------------ turno completo


async def test_turno_sin_respuesta_sale_vacio_sin_pausa_ni_contingencia():
    llm = ScriptedLLM(call_resp(NO_REPLY), text_resp("¡Con gusto!"))
    out = await run(llm, make_payload(inbound={"text": "ok gracias 👍"}))
    assert out.reply_text == "" and out.media == [] and out.fallback is False
    assert out.skipped_reason == "no_reply"
    assert out.no_reply_reason == "Agradeció y se despidió; nada pendiente"
    assert out.escalated is False and "conversation_paused" not in out.actions_performed
    assert out.tool_trace[0]["name"] == "sin_respuesta"
    # Sin otra ronda del modelo ni reintentos.
    assert len(llm.calls) == 1
    assert FALLBACK_DOWN not in out.reply_text and FALLBACK_EMPTY not in out.reply_text


async def test_no_dispara_reintentos_forzados():
    llm = ScriptedLLM(call_resp(NO_REPLY))
    # Sin la marca, «descuento» forzaría crear_escalacion en un reintento; aquí no.
    out = await run(llm, make_payload(inbound={"text": "gracias, lo del descuento ya lo hablé"}))
    assert len(llm.calls) == 1 and out.skipped_reason == "no_reply"


@respx.mock
async def test_junto_a_una_accion_en_la_misma_ronda_se_rechaza_y_responde():
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"id": "e1"}})
    )
    llm = ScriptedLLM(
        call_resp(NO_REPLY, ("crear_escalacion", {"reason": "user_request"})),
        text_resp("Listo, un asesor te escribe pronto 😊"),
    )
    out = await run(llm, make_payload(inbound={"text": "gracias, que me llame un asesor"}))
    assert out.skipped_reason is None and out.no_reply_reason is None
    assert out.reply_text == "Listo, un asesor te escribe pronto 😊"
    assert len(llm.calls) == 2


@respx.mock
async def test_sin_respuesta_tras_buscar_se_rechaza_y_no_sale_vacio():
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            200, json={"success": True, "data": {"properties": [prop(PROP_A, "Casa")], "total": 1}}
        )
    )
    respx.post(f"{GW}/update-lead").mock(return_value=httpx.Response(200, json={"success": True}))
    respx.post(f"{GW}/log-property-views").mock(
        return_value=httpx.Response(200, json={"success": True})
    )
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {"operation_type": "sale"})),
        call_resp(NO_REPLY),
        text_resp("Tengo esta casa en Chapinero 🏡 ¿te cuento más?"),
    )
    out = await run(llm, make_payload(inbound={"text": "busco casa"}))
    assert out.skipped_reason is None and out.reply_text.startswith("Tengo esta casa")


# ------------------------------------------------------------------ prompt y habilitación


def test_declarada_con_cuando_si_y_cuando_nunca():
    decl = next(d for d in DECLARATIONS if d["name"] == "sin_respuesta")
    assert decl["parameters"]["required"] == ["motivo"]
    text = decl["description"]
    for frase in ("NO necesita respuesta", "NUNCA", "pregunta abierta", "Ante la duda, responde"):
        assert frase in text, frase


def test_prompt_dice_cuando_usarla_y_cuando_no():
    p = prompt_of()
    assert NO_ANSWER_HEADING in p
    i = p.index(NO_ANSWER_HEADING)
    section = p[i : i + 900]
    assert "sin_respuesta" in section and "sin pausar" in section
    assert "pregunta" in section and "responde" in section
    # Va antes de la pausa (lo liviano primero) y en la parte estática del prompt.
    assert section.index("sin_respuesta") < section.index("pausar_conversacion")
    assert p.index(NO_ANSWER_HEADING) < p.index("**CONTEXTO DEL TURNO")


def test_por_defecto_habilitada_y_la_lista_de_la_api_la_apaga():
    assert "sin_respuesta" in resolve_payload(make_payload()).tools
    a = resolve_payload(make_payload(assistant_config={"tools": ["buscar_propiedades"]}))
    assert "sin_respuesta" not in a.tools  # API anterior: no entendería `no_reply`
    p = prompt_of({"tools": ["buscar_propiedades", "pausar_conversacion"]})
    assert "sin_respuesta" not in p and NO_ANSWER_HEADING in p


def test_escrita_como_texto_cuenta_como_codigo():
    assert looks_like_code('sin_respuesta(motivo="gracias")')
