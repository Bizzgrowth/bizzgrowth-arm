"""Adaptador nativo de Anthropic (Messages API): traducción ida y vuelta y turno completo."""

import json

import httpx
import pytest
import respx
from conftest import GW, LEAD_ID, PROP_A, TENANT_ID, make_payload, make_settings, prop
from google.genai import types

from agent.engine import run_agent
from agent.providers.anthropic import (
    ANTHROPIC_BASE_URL,
    SIGNATURE_PREFIX,
    AnthropicLLM,
    to_messages,
    to_response,
)
from agent.providers.errors import ProviderError
from tools.gateway import GatewayClient

URL = f"{ANTHROPIC_BASE_URL}/messages"


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def message(content: list[dict], usage: dict | None = None, stop: str = "end_turn"):
    return httpx.Response(
        200,
        json={
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": "claude-haiku-5-5",
            "content": content,
            "stop_reason": stop,
            "usage": usage or {"input_tokens": 10, "output_tokens": 5},
        },
    )


def tool_cfg(force: list[str] | None = None) -> types.GenerateContentConfig:
    tool = types.Tool(
        function_declarations=[
            types.FunctionDeclaration(
                name="a",
                description="A",
                parameters={"type": "OBJECT", "properties": {"x": {"type": "STRING"}}},
            ),
            types.FunctionDeclaration(name="b", description="B", parameters={"type": "OBJECT"}),
        ]
    )
    kw: dict = {"system_instruction": "sistema", "tools": [tool], "temperature": 0.8}
    if force:
        kw["tool_config"] = types.ToolConfig(
            function_calling_config=types.FunctionCallingConfig(
                mode=types.FunctionCallingConfigMode.ANY, allowed_function_names=force
            )
        )
    return types.GenerateContentConfig(**kw)


def test_historial_a_bloques_con_razonamiento_firmado_y_resultados_primero():
    contents = [
        types.Content(role="user", parts=[types.Part(text="hola")]),
        types.Content(
            role="model",
            parts=[
                types.Part(text="pensé", thought=True, thought_signature=SIGNATURE_PREFIX + b"s1"),
                types.Part(text="ajeno", thought=True),  # razonamiento de otro proveedor
                types.Part(function_call=types.FunctionCall(id="toolu_1", name="a", args={"x": 1})),
                types.Part(function_call=types.FunctionCall(name="b", args={})),  # sin id
            ],
        ),
        types.Content(
            role="user",
            parts=[
                types.Part.from_function_response(name="a", response={"ok": 1}),
                types.Part.from_function_response(name="b", response={"ok": 2}),
            ],
        ),
    ]
    msgs = to_messages(contents)
    assert msgs[0] == {"role": "user", "content": [{"type": "text", "text": "hola"}]}
    blocks = msgs[1]["content"]
    assert blocks[0] == {"type": "thinking", "thinking": "pensé", "signature": "s1"}
    assert [b["type"] for b in blocks] == ["thinking", "tool_use", "tool_use"]
    generated = blocks[2]["id"]
    assert blocks[1]["id"] == "toolu_1" and generated.startswith("toolu_")
    results = msgs[2]["content"]
    assert [(r["type"], r["tool_use_id"]) for r in results] == [
        ("tool_result", "toolu_1"),
        ("tool_result", generated),
    ]
    assert json.loads(results[0]["content"]) == {"ok": 1}


def test_respuesta_a_genai_con_consumo_y_cache():
    r = to_response(
        {
            "content": [
                {"type": "thinking", "thinking": "", "signature": "sig"},
                {"type": "text", "text": "listo"},
                {"type": "tool_use", "id": "toolu_9", "name": "a", "input": {"x": "y"}},
            ],
            "usage": {
                "input_tokens": 50,
                "output_tokens": 20,
                "cache_read_input_tokens": 100,
                "cache_creation_input_tokens": 30,
            },
        }
    )
    parts = r.candidates[0].content.parts
    assert parts[0].thought and parts[0].thought_signature == SIGNATURE_PREFIX + b"sig"
    assert parts[1].text == "listo"
    assert parts[2].function_call.id == "toolu_9" and parts[2].function_call.args == {"x": "y"}
    meta = r.usage_metadata
    assert (meta.prompt_token_count, meta.cached_content_token_count) == (180, 100)
    assert meta.candidates_token_count == 20


def test_cuerpo_sin_temperatura_con_sistema_aparte_y_herramienta_forzada():
    llm = AnthropicLLM("sk-ant-prueba")
    contents = [types.Content(role="user", parts=[types.Part(text="hola")])]
    body = llm.body("claude-haiku-5-5", contents, tool_cfg(["b"]))
    assert "temperature" not in body and body["max_tokens"] == 4096
    assert body["system"][0]["text"] == "sistema"
    assert body["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert body["tool_choice"] == {"type": "tool", "name": "b"}
    assert [t["name"] for t in body["tools"]] == ["b"]
    assert body["tools"][0]["input_schema"]["type"] == "object"
    assert body["output_config"] == {"effort": "low"}
    varias = llm.body("claude-haiku-5-5", contents, tool_cfg(["a", "b"]))
    assert varias["tool_choice"] == {"type": "any"}
    libre = llm.body("claude-haiku-5-5", contents, tool_cfg())
    assert "tool_choice" not in libre and len(libre["tools"]) == 2
    assert libre["tools"][0]["input_schema"]["properties"] == {"x": {"type": "string"}}


@respx.mock
async def test_modelo_que_rechaza_forzar_se_reintenta_en_auto_y_lo_recuerda():
    rechazo = httpx.Response(
        400,
        json={
            "type": "error",
            "error": {
                "type": "invalid_request_error",
                "message": "tool_choice forcing tool use is not supported for this model",
            },
        },
    )
    route = respx.post(URL).mock(
        side_effect=[rechazo, message([{"type": "text", "text": "hola"}]), message([])]
    )
    llm = AnthropicLLM("k")
    contents = [types.Content(role="user", parts=[types.Part(text="hola")])]
    await llm.generate(model="claude-sonnet-5-5", contents=contents, config=tool_cfg(["b"]))
    bodies = [json.loads(c.request.content) for c in route.calls]
    assert "tool_choice" in bodies[0] and "tool_choice" not in bodies[1]
    await llm.generate(model="claude-sonnet-5-5", contents=contents, config=tool_cfg(["b"]))
    assert "tool_choice" not in json.loads(route.calls[2].request.content)


@pytest.mark.parametrize(
    ("status", "msg", "kind"),
    [
        (401, "invalid x-api-key", "auth"),
        (429, "rate limited", "rate_limit"),
        (529, "Overloaded", "server"),
        (400, "Your credit balance is too low to access the Anthropic API", "rate_limit"),
        (400, "messages.0.content: Field required", "bad_request"),
    ],
)
@respx.mock
async def test_errores_traducidos_sin_la_clave(status, msg, kind):
    respx.post(URL).mock(
        return_value=httpx.Response(
            status,
            json={"type": "error", "error": {"type": "x", "message": f"{msg} sk-ant-123456789"}},
        )
    )
    llm = AnthropicLLM("sk-ant-123456789")
    with pytest.raises(ProviderError) as err:
        await llm.generate(model="m", contents=[], config=types.GenerateContentConfig())
    assert err.value.kind == kind and err.value.code == status
    assert "sk-ant-123456789" not in str(err.value)
    assert "sk-ant-123456789" not in repr(llm)


@respx.mock
async def test_turno_completo_con_anthropic_y_herramienta():
    respx.post(f"{GW}/search-properties").mock(
        return_value=ok({"properties": [prop(PROP_A, "Apto Laureles", "REF9")], "total": 1})
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    route = respx.post(URL).mock(
        side_effect=[
            message(
                [
                    {"type": "thinking", "thinking": "", "signature": "firma-1"},
                    {
                        "type": "tool_use",
                        "id": "toolu_A",
                        "name": "buscar_propiedades",
                        "input": {"zone": "Laureles"},
                    },
                ],
                stop="tool_use",
            ),
            message(
                [{"type": "text", "text": "Mira esta:\n🏠 *Apto Laureles*\nRef: REF9"}],
                usage={"input_tokens": 30, "output_tokens": 8, "cache_read_input_tokens": 70},
            ),
        ]
    )
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID, turn_token="bt1.a.b")  # noqa: S106
    payload = make_payload(inbound={"text": "busco en Laureles", "sender_name": "Juan"})
    out = await run_agent(
        payload, settings=make_settings(), llm=AnthropicLLM("sk-ant-x"), gateway=gw
    )
    await gw.aclose()

    assert out.reply_text.startswith("Mira esta") and out.media[0].property_id == PROP_A
    assert out.usage.tokens_in == 10 + 100 and out.usage.tokens_cached == 70
    first, second = (json.loads(c.request.content) for c in route.calls)
    assert route.calls[0].request.headers["x-api-key"] == "sk-ant-x"
    assert route.calls[0].request.headers["anthropic-version"] == "2023-06-01"
    assert first["messages"][-1]["content"][-1]["text"] == "busco en Laureles"
    assert "temperature" not in first
    # La segunda devuelve el razonamiento firmado + la llamada, y después el resultado.
    assistant, user = second["messages"][-2], second["messages"][-1]
    assert assistant["content"][0] == {"type": "thinking", "thinking": "", "signature": "firma-1"}
    assert assistant["content"][1]["id"] == "toolu_A"
    assert user["content"][0]["type"] == "tool_result"
    assert user["content"][0]["tool_use_id"] == "toolu_A"
    assert "Apto Laureles" in user["content"][0]["content"]
    assert "bt1.a.b" not in json.dumps([first, second])
