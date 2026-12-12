"""Cadena de respaldo (`FallbackLLM`) dentro del turno del agente."""

import asyncio
import json
import logging
import time

import httpx
import pytest
import respx
from conftest import (
    GW,
    PROP_A,
    TENANT_ID,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)
from google.genai import types

from agent.engine import FALLBACK_DOWN, run_agent
from agent.providers.anthropic import ANTHROPIC_BASE_URL, SIGNATURE_PREFIX, AnthropicLLM
from agent.providers.chain import (
    GEMINI_SKIP_SIGNATURE,
    FallbackLLM,
    Link,
    _for_gemini,
    link_budget,
)
from agent.providers.errors import ProviderError
from agent.providers.openai_compat import DEEPSEEK_BASE_URL, OpenAICompatLLM
from tools.gateway import GatewayClient

DS_URL = f"{DEEPSEEK_BASE_URL}/chat/completions"
AN_URL = f"{ANTHROPIC_BASE_URL}/messages"
DS_KEY = "sk-deepseek-secreta-123"
AN_KEY = "sk-ant-secreta-456"


def ds_link(key: str = DS_KEY) -> Link:
    return Link("deepseek", "deepseek-flash", OpenAICompatLLM(key), api_key=key)


def an_link(key: str = AN_KEY) -> Link:
    return Link("anthropic", "claude-haiku-5-5", AnthropicLLM(key), api_key=key)


def an_text(text: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "content": [{"type": "text", "text": text}],
            "usage": {"input_tokens": 7, "output_tokens": 3},
        },
    )


async def turn(llm, **kw):
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID)
    try:
        return await run_agent(make_payload(), settings=make_settings(), llm=llm, gateway=gw, **kw)
    finally:
        await gw.aclose()


def test_reparto_del_plazo_deja_tiempo_al_respaldo():
    kw = {"link_timeout": 20.0, "reserve": 15.0}
    assert link_budget(40.0, last=False, **kw) == 20.0  # 40 s: el primero 20, quedan 20
    assert link_budget(22.0, last=False, **kw) == 11.0  # poco tiempo: la mitad para cada uno
    assert link_budget(10.0, last=False, **kw) == 5.0
    assert link_budget(12.0, last=True, **kw) == 12.0  # el último usa lo que queda
    assert link_budget(None, last=False, **kw) == 20.0  # sin plazo de turno: el por eslabón


@respx.mock
async def test_503_del_primero_responde_el_segundo_y_attempts_lo_refleja():
    respx.post(DS_URL).mock(return_value=httpx.Response(503, json={"error": {"message": "caído"}}))
    respx.post(AN_URL).mock(return_value=an_text("¡Hola Juan! ¿Qué buscas? 🏡"))
    out = await turn(FallbackLLM([ds_link(), an_link()]))
    assert out.reply_text.startswith("¡Hola Juan!") and out.fallback is False
    u = out.usage
    assert u.provider == "anthropic" and u.model == "claude-haiku-5-5"
    assert [(a.provider, a.ok, a.error) for a in u.attempts] == [
        ("deepseek", False, "server"),
        ("anthropic", True, None),
    ]
    assert u.attempts[1].rounds == 1 and u.attempts[1].tokens_in == 7
    assert (u.tokens_in, u.tokens_out, u.rounds) == (7, 3, 1)


@respx.mock
async def test_401_pasa_al_siguiente():
    respx.post(DS_URL).mock(
        return_value=httpx.Response(401, json={"error": {"message": "Authentication Fails"}})
    )
    respx.post(AN_URL).mock(return_value=an_text("Hola 👋"))
    out = await turn(FallbackLLM([ds_link(), an_link()]))
    assert out.reply_text == "Hola 👋" and out.usage.attempts[0].error == "auth"


@respx.mock
async def test_todos_caidos_da_la_contingencia_amable():
    respx.post(DS_URL).mock(return_value=httpx.Response(429, json={"error": {"message": "x"}}))
    respx.post(AN_URL).mock(side_effect=httpx.ConnectError("sin red"))
    out = await turn(FallbackLLM([ds_link(), an_link()]))
    assert out.fallback is True and out.reply_text == FALLBACK_DOWN
    assert out.skipped_reason == "model_unavailable"
    assert "técnico" not in FALLBACK_DOWN and "asesor" in FALLBACK_DOWN
    assert out.usage.provider == ""
    assert [(a.ok, a.error) for a in out.usage.attempts] == [
        (False, "rate_limit"),
        (False, "connection"),
    ]


class SlowLLM:
    async def generate(self, *, model, contents, config):
        await asyncio.sleep(10)


async def test_el_primero_lento_no_se_come_el_plazo_del_respaldo():
    second = ScriptedLLM(text_resp("Hola, llegué a tiempo"))
    llm = FallbackLLM(
        [Link("deepseek", "lento", SlowLLM()), Link("anthropic", "rapido", second)],
        link_timeout_seconds=5.0,
        reserve_seconds=0.8,
    )
    started = time.monotonic()
    out = await turn(llm, turn_deadline_seconds=2.0)
    elapsed = time.monotonic() - started
    assert out.reply_text == "Hola, llegué a tiempo" and out.fallback is False
    assert out.usage.attempts[0].error == "timeout" and out.usage.provider == "anthropic"
    # El primero se corta a ~1 s (plazo − reserva); el turno completo cabe en el plazo de 2 s. Margen
    # de 0,6 s para máquinas cargadas (2026-12-07: 2,14 s con cuatro agentes corriendo pruebas); sin el
    # arreglo el respaldo ni llegaría a responder (fallback=True arriba).
    assert elapsed < 2.6
    # El respaldo recibió su propio plazo (lo que quedaba), no los 20 s por defecto.
    assert second.calls[0]["config"].http_options.timeout <= 1000


@respx.mock
async def test_pegajosa_las_rondas_siguientes_van_al_que_respondio_con_su_modelo():
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {"properties": [prop(PROP_A, "Apto", "R1")], "total": 1},
            },
        )
    )
    respx.post(f"{GW}/log-property-views").mock(
        return_value=httpx.Response(201, json={"success": True, "data": {"count": 1}})
    )
    first = ScriptedLLM(ProviderError(503, "caído"))
    second = ScriptedLLM(call_resp(("buscar_propiedades", {})), text_resp("🏠 *Apto*\nRef: R1"))
    llm = FallbackLLM([Link("deepseek", "m1", first), Link("anthropic", "m2", second)])
    out = await turn(llm)
    assert out.reply_text.startswith("🏠") and len(first.calls) == 1 and len(second.calls) == 2
    assert {c["model"] for c in second.calls} == {"m2"}  # el `model` del bucle se ignora
    assert out.usage.attempts[1].rounds == 2 and out.usage.tool_calls == 1


async def test_bad_request_se_registra_como_error_y_pasa_al_siguiente(caplog):
    first = ScriptedLLM(ProviderError(400, "Invalid 'messages[3]'"))
    llm = FallbackLLM(
        [Link("openai", "gpt-5-mini", first), Link("gemini", "g", ScriptedLLM(text_resp("ok")))]
    )
    with caplog.at_level(logging.WARNING, logger="agent.providers.chain"):
        out = await turn(llm)
    assert out.reply_text == "ok" and out.usage.attempts[0].error == "bad_request"
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert errors and "Invalid 'messages[3]'" in errors[0].getMessage()


@respx.mock
async def test_las_claves_no_aparecen_en_registros_ni_en_la_respuesta(caplog):
    respx.post(DS_URL).mock(
        return_value=httpx.Response(
            401, json={"error": {"message": f"Incorrect API key provided: {DS_KEY}"}}
        )
    )
    respx.post(AN_URL).mock(
        return_value=httpx.Response(500, json={"error": {"message": f"boom {AN_KEY}"}})
    )
    llm = FallbackLLM([ds_link(), an_link()])
    with caplog.at_level(logging.DEBUG):
        out = await turn(llm)
    dump = out.model_dump_json() + repr(llm) + repr(llm.links)
    for key in (DS_KEY, AN_KEY):
        assert key not in caplog.text and key not in dump
    assert "proveedor deepseek" in caplog.text  # sí se registra qué falló


def test_historial_ajeno_apto_para_gemini_3():
    contents = [
        types.Content(role="user", parts=[types.Part(text="hola")]),
        types.Content(
            role="model",
            parts=[
                types.Part(text="x", thought=True, thought_signature=SIGNATURE_PREFIX + b"s"),
                types.Part(text="y", thought=True),
                types.Part(function_call=types.FunctionCall(id="call_1", name="a", args={})),
            ],
        ),
    ]
    out = _for_gemini(Link("gemini", "gemini-3.1-flash-lite", ScriptedLLM()), contents)
    parts = out[1].parts
    assert len(parts) == 1 and parts[0].function_call.name == "a"
    assert parts[0].thought_signature == GEMINI_SKIP_SIGNATURE
    assert contents[1].parts[2].thought_signature is None  # el original no se toca
    # Lo que ya firmó Gemini queda igual.
    own = types.Content(
        role="model",
        parts=[types.Part(function_call=types.FunctionCall(name="a"), thought_signature=b"g")],
    )
    assert _for_gemini(Link("gemini", "gemini-3.1-flash-lite", ScriptedLLM()), [own])[0] == own


def test_cadena_vacia_no_se_permite():
    with pytest.raises(ValueError):
        FallbackLLM([])


@respx.mock
async def test_turno_sin_plazo_cada_eslabon_usa_su_tope():
    route = respx.post(AN_URL).mock(return_value=an_text("hola"))
    out = await turn(FallbackLLM([an_link()]), turn_deadline_seconds=None)
    assert out.reply_text == "hola" and json.loads(route.calls[0].request.content)["model"]
