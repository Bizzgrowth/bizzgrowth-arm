"""Proveedor compatible con OpenAI (DeepSeek): traducción ida y vuelta y turno completo."""

import json

import httpx
import respx
from conftest import GW, LEAD_ID, PROP_A, TENANT_ID, make_payload, make_settings, prop
from google.genai import types

from agent.engine import FALLBACK_DOWN, run_agent
from agent.providers.openai_compat import (
    DEEPSEEK_BASE_URL,
    OpenAICompatLLM,
    json_schema,
    to_messages,
    to_response,
)
from app.config import Settings
from tools.gateway import GatewayClient

URL = f"{DEEPSEEK_BASE_URL}/chat/completions"


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def completion(message: dict, usage: dict | None = None) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"index": 0, "message": {"role": "assistant", **message}}],
            "usage": usage or {"prompt_tokens": 10, "completion_tokens": 5},
        },
    )


def test_esquema_de_gemini_a_json_schema():
    s = json_schema(
        {
            "type": "OBJECT",
            "properties": {"zona": {"type": "STRING", "nullable": True}, "n": {"type": "INTEGER"}},
            "required": [],
        }
    )
    assert s == {
        "type": "object",
        "properties": {"zona": {"type": ["string", "null"]}, "n": {"type": "integer"}},
    }


def test_historial_con_llamadas_y_respuestas_conserva_ids_y_orden():
    contents = [
        types.Content(role="user", parts=[types.Part(text="hola")]),
        types.Content(
            role="model",
            parts=[
                types.Part(text="pienso", thought=True),
                types.Part(function_call=types.FunctionCall(id="c1", name="a", args={"x": 1})),
                types.Part(function_call=types.FunctionCall(id="c2", name="b", args={})),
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
    msgs = to_messages("sistema", contents)
    assert msgs[0] == {"role": "system", "content": "sistema"}
    assert msgs[1] == {"role": "user", "content": "hola"}
    assert [c["id"] for c in msgs[2]["tool_calls"]] == ["c1", "c2"]
    assert msgs[2]["reasoning_content"] == "pienso" and msgs[2]["content"] == ""
    assert [(m["role"], m["tool_call_id"]) for m in msgs[3:]] == [("tool", "c1"), ("tool", "c2")]
    assert json.loads(msgs[3]["content"]) == {"ok": 1}


def test_respuesta_y_consumo_sin_contar_dos_veces_el_razonamiento():
    r = to_response(
        {
            "choices": [{"message": {"content": "listo", "reasoning_content": "pensé"}}],
            "usage": {
                "prompt_tokens": 100,
                "completion_tokens": 30,
                "completion_tokens_details": {"reasoning_tokens": 12},
                "prompt_cache_hit_tokens": 40,
            },
        }
    )
    parts = r.candidates[0].content.parts
    assert parts[0].thought and parts[1].text == "listo"
    meta = r.usage_metadata
    assert (meta.prompt_token_count, meta.candidates_token_count) == (100, 18)
    assert (meta.thoughts_token_count, meta.cached_content_token_count) == (12, 40)


def test_forzar_herramienta_apaga_el_razonamiento():
    llm = OpenAICompatLLM("k")
    tool = types.Tool(
        function_declarations=[
            types.FunctionDeclaration(name="a", description="A", parameters={"type": "OBJECT"}),
            types.FunctionDeclaration(name="b", description="B", parameters={"type": "OBJECT"}),
        ]
    )
    forced = types.GenerateContentConfig(
        system_instruction="s",
        tools=[tool],
        tool_config=types.ToolConfig(
            function_calling_config=types.FunctionCallingConfig(
                mode=types.FunctionCallingConfigMode.ANY, allowed_function_names=["b"]
            )
        ),
    )
    body = llm.body("deepseek-flash", [], forced)
    assert body["tool_choice"] == {"type": "function", "function": {"name": "b"}}
    assert body["thinking"] == {"type": "disabled"} and "reasoning_effort" not in body
    assert [t["function"]["name"] for t in body["tools"]] == ["b"]
    normal = llm.body("deepseek-flash", [], types.GenerateContentConfig(tools=[tool]))
    assert normal["reasoning_effort"] == "low" and "tool_choice" not in normal


def test_config_deepseek():
    s = Settings(
        _env_file=None, ai_internal_token="t" * 20, ai_provider="deepseek", deepseek_api_key="k"
    )
    assert s.ai_configured and s.deepseek_enabled
    assert s.model_agent == "deepseek-flash" and s.memory_model == "deepseek-flash"
    sin_clave = Settings(_env_file=None, ai_internal_token="t" * 20, ai_provider="deepseek")
    assert not sin_clave.ai_configured


@respx.mock
async def test_turno_completo_con_deepseek():
    respx.post(f"{GW}/search-properties").mock(
        return_value=ok({"properties": [prop(PROP_A, "Apto Laureles", "REF9")], "total": 1})
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    route = respx.post(URL).mock(
        side_effect=[
            completion(
                {
                    "content": "",
                    "reasoning_content": "debo buscar",
                    "tool_calls": [
                        {
                            "id": "call_1",
                            "type": "function",
                            "function": {
                                "name": "buscar_propiedades",
                                "arguments": '{"zone": "Laureles"}',
                            },
                        }
                    ],
                }
            ),
            completion(
                {"content": "Mira esta:\n🏠 *Apto Laureles*\n💰 $450.000.000 COP\nRef: REF9"}
            ),
        ]
    )
    llm = OpenAICompatLLM("sk-prueba")
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID, turn_token="bt1.a.b")  # noqa: S106
    payload = make_payload(inbound={"text": "busco en Laureles", "sender_name": "Juan"})
    out = await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    await gw.aclose()

    assert out.reply_text.startswith("Mira esta") and out.media[0].property_id == PROP_A
    assert out.usage.tokens_in == 20
    first = json.loads(route.calls[0].request.content)
    second = json.loads(route.calls[1].request.content)
    assert route.calls[0].request.headers["authorization"] == "Bearer sk-prueba"
    assert first["messages"][0]["role"] == "system"
    assert first["messages"][-1] == {"role": "user", "content": "busco en Laureles"}
    assert {"buscar_propiedades", "solicitar_cita"} <= {
        t["function"]["name"] for t in first["tools"]
    }
    # La segunda lleva la llamada (con su razonamiento) y el resultado de la herramienta.
    assistant, tool = second["messages"][-2], second["messages"][-1]
    assert assistant["tool_calls"][0]["id"] == "call_1"
    assert assistant["reasoning_content"] == "debo buscar"
    assert tool["role"] == "tool" and tool["tool_call_id"] == "call_1"
    assert "Apto Laureles" in tool["content"]
    assert "bt1.a.b" not in json.dumps([first, second])


@respx.mock
async def test_proveedor_caido_da_contingencia():
    respx.post(URL).mock(return_value=httpx.Response(503, json={"error": {"message": "caído"}}))
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID)
    out = await run_agent(
        make_payload(), settings=make_settings(), llm=OpenAICompatLLM("k"), gateway=gw
    )
    await gw.aclose()
    assert out.fallback is True and out.reply_text == FALLBACK_DOWN


def test_ronda_con_tools_sin_razonamiento_lleva_reasoning_content_vacio():
    """DeepSeek (V4 Pro) da 400 si una ronda con tools no trae `reasoning_content` (p. ej. una
    ronda forzada sin razonamiento o hecha por otro proveedor): se envía vacío."""
    contents = [
        types.Content(role="user", parts=[types.Part(text="busca")]),
        types.Content(
            role="model",
            parts=[types.Part(function_call=types.FunctionCall(id="c1", name="a", args={}))],
        ),
        types.Content(
            role="user", parts=[types.Part.from_function_response(name="a", response={"ok": 1})]
        ),
    ]
    assistant = to_messages("s", contents)[2]
    assert assistant["tool_calls"][0]["id"] == "c1" and assistant["reasoning_content"] == ""
    sin_razonamiento = to_messages("s", contents, reasoning=False)[2]
    assert "reasoning_content" not in sin_razonamiento
