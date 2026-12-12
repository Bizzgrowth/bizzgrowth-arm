"""`marcar_spam` — la IA propone, la API decide; el turno marcado termina sin texto."""

import datetime as dt
import json

import httpx
import pytest
import respx
from conftest import (
    BASE,
    GW,
    LEAD_ID,
    TENANT_ID,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    text_resp,
)

from agent.assistant import resolve_payload
from agent.assistant.sections.spam import SPAM_RULES, spam_hint_text
from agent.engine import run_agent
from agent.filters import sanitize_response
from agent.prompts import build_system_instruction
from app.schemas import SpamCheckIn
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.state import RunState

TURN = "turno-firmado"
NOW = dt.datetime(2026, 11, 6, 15, 0, tzinfo=dt.UTC)
SPAM = ("marcar_spam", {"categoria": "scam", "detalle": "Premio falso con enlace acortado"})


async def _no_sleep(_: float) -> None:
    return None


async def run(llm, payload, *, turn: bool = True):
    gw = GatewayClient(
        BASE, "svc-key", TENANT_ID, sleep=_no_sleep, turn_token=TURN if turn else None
    )
    try:
        return await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()


def marked():
    return httpx.Response(
        200,
        json={
            "success": True,
            "data": {"marked": True, "already_marked": False, "conversation_id": "c"},
        },
    )


def refused(message: str):
    return httpx.Response(
        409,
        json={"success": False, "error": {"code": "CONFLICT", "message": message}},
    )


def prompt_of(block=None, **payload) -> str:
    a = resolve_payload(make_payload(assistant_config=block, **payload))
    return build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        assistant=a,
    )


# ------------------------------------------------------------------ turno completo


@respx.mock
async def test_marcado_termina_el_turno_sin_texto():
    route = respx.post(f"{GW}/mark-spam").mock(return_value=marked())
    llm = ScriptedLLM(call_resp(SPAM), text_resp("Gracias, no nos interesa."))
    out = await run(llm, make_payload(inbound={"text": "Ganaste un premio: bit.ly/x"}))
    assert route.call_count == 1
    body = json.loads(route.calls[0].request.content)
    # Solo categoría y detalle: la conversación y el lead los pone la API con el turno firmado.
    assert body == {
        "tenant_id": TENANT_ID,
        "category": "scam",
        "detail": "Premio falso con enlace acortado",
    }
    assert route.calls[0].request.headers.get("X-Bot-Turn") == TURN
    assert out.reply_text == "" and out.media == [] and out.fallback is False
    assert out.skipped_reason == "bot_paused"
    assert "spam_marked" in out.actions_performed
    assert len(llm.calls) == 1


@respx.mock
async def test_la_api_se_niega_y_el_asistente_responde_normal():
    respx.post(f"{GW}/mark-spam").mock(
        return_value=refused("No es spam: el cliente muestra interés inmobiliario.")
    )
    llm = ScriptedLLM(call_resp(SPAM), text_resp("¡Claro! ¿Qué zona te interesa?"))
    out = await run(llm, make_payload(inbound={"text": "busco apto, mira bit.ly/presupuesto"}))
    assert out.reply_text == "¡Claro! ¿Qué zona te interesa?" and out.skipped_reason is None
    # El modelo recibió la instrucción de la API (no marcó nada).
    second = llm.calls[1]["contents"][-1].parts[0].function_response.response
    assert "interés inmobiliario" in second["error"]


# ------------------------------------------------------------------ herramienta


async def test_categoria_invalida_o_sin_detalle(gateway):
    rt = ToolRuntime(gateway, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID))
    bad = await rt.execute("marcar_spam", {"categoria": "loquesea", "detalle": "xx yy"})
    assert bad["success"] is False and "categoria" in bad["error"]
    short = await rt.execute("marcar_spam", {"categoria": "scam", "detalle": "x"})
    assert short["success"] is False
    assert rt.state.agent_paused is None


@pytest.mark.parametrize(
    ("alias", "category"),
    [("estafa", "scam"), ("Bot empresa", "company_bot"), ("encuesta", "survey")],
)
@respx.mock
async def test_alias_en_espanol(alias, category):
    route = respx.post(f"{GW}/mark-spam").mock(return_value=marked())
    gw = GatewayClient(BASE, "svc-key", TENANT_ID, sleep=_no_sleep, turn_token=TURN)
    try:
        rt = ToolRuntime(gw, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID))
        res = await rt.execute("marcar_spam", {"categoria": alias, "detalle": "promo masiva"})
    finally:
        await gw.aclose()
    assert res["success"] is True
    assert json.loads(route.calls[0].request.content)["category"] == category


async def test_sin_turno_firmado_no_marca(gateway):
    rt = ToolRuntime(gateway, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID))
    res = await rt.execute(*SPAM)
    assert res["success"] is False and rt.state.agent_paused is None


# ------------------------------------------------------------------ prompt


def test_regla_de_spam_en_el_prefijo_solo_con_la_herramienta():
    assert SPAM_RULES in prompt_of()
    sin = prompt_of(
        {
            "schema_version": 2,
            "version": {"id": None, "number": None, "mode": "default"},
            "tools": ["buscar_propiedades", "actualizar_lead", "crear_escalacion"],
        }
    )
    assert "marcar_spam" not in sin


def test_pista_del_turno():
    hint = spam_hint_text(SpamCheckIn(category="scam", signals=["premio o sorteo"]))
    assert "premio o sorteo" in hint and "marcar_spam" in hint
    assert spam_hint_text(None) == "" and spam_hint_text(SpamCheckIn(signals=[])) == ""


@respx.mock
async def test_la_pista_llega_al_modelo_en_el_contexto_del_turno():
    llm = ScriptedLLM(text_resp("Hola 👋 ¿buscas algún inmueble?"))
    payload = make_payload(
        inbound={"text": "Vendo seguidores reales"},
        context={
            "shown_property_ids": [],
            "media_sent": [],
            "spam_check": {"category": "promotion", "signals": ["vende seguidores o likes"]},
        },
    )
    await run(llm, payload)
    system = str(llm.calls[0]["config"].system_instruction)
    assert "Posible SPAM" in system and "vende seguidores o likes" in system


def test_el_nombre_de_la_herramienta_no_se_filtra_al_cliente():
    out = sanitize_response('marcar_spam(categoria="scam", detalle="x")\nHola, ¿en qué te ayudo?')
    assert "marcar_spam" not in out
