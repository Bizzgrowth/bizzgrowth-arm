"""Perfil de OpenAI sobre el adaptador compatible (razonamiento sin temperatura, etc.)."""

import json

import httpx
import pytest
import respx
from google.genai import types

from agent.providers.errors import ProviderError
from agent.providers.openai_compat import OPENAI_BASE_URL, OpenAICompatLLM

URL = f"{OPENAI_BASE_URL}/chat/completions"
CONTENTS = [
    types.Content(role="user", parts=[types.Part(text="hola")]),
    types.Content(
        role="model",
        parts=[
            types.Part(text="razoné", thought=True),
            types.Part(function_call=types.FunctionCall(id="c1", name="a", args={})),
        ],
    ),
    types.Content(role="user", parts=[types.Part.from_function_response(name="a", response={})]),
]


def cfg(**kw) -> types.GenerateContentConfig:
    tool = types.Tool(
        function_declarations=[
            types.FunctionDeclaration(name="a", description="A", parameters={"type": "OBJECT"})
        ]
    )
    return types.GenerateContentConfig(
        system_instruction="s", temperature=0.7, max_output_tokens=900, tools=[tool], **kw
    )


def completion(text: str = "listo") -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"role": "assistant", "content": text}}],
            "usage": {
                "prompt_tokens": 40,
                "completion_tokens": 12,
                "completion_tokens_details": {"reasoning_tokens": 4},
                "prompt_tokens_details": {"cached_tokens": 16},
            },
        },
    )


def test_modelo_de_razonamiento_sin_temperatura_con_max_completion_tokens():
    llm = OpenAICompatLLM("sk-x", profile="openai")
    body = llm.body("gpt-5-mini", CONTENTS, cfg())
    assert "temperature" not in body and "max_tokens" not in body
    assert body["max_completion_tokens"] == 900
    assert body["reasoning_effort"] == "low"
    assert "thinking" not in body
    # OpenAI no recibe el razonamiento de otros proveedores (`reasoning_content` es de DeepSeek).
    assert all("reasoning_content" not in m for m in body["messages"])
    o_series = llm.body("o4-mini", CONTENTS, cfg())
    assert "temperature" not in o_series and o_series["reasoning_effort"] == "low"


def test_modelo_sin_razonamiento_conserva_temperatura_y_no_manda_esfuerzo():
    llm = OpenAICompatLLM("sk-x", profile="openai")
    body = llm.body("gpt-4.1-mini", CONTENTS, cfg())
    assert body["temperature"] == 0.7 and body["max_completion_tokens"] == 900
    assert "reasoning_effort" not in body


def test_forzar_en_openai_no_apaga_el_razonamiento_como_en_deepseek():
    forced = cfg(
        tool_config=types.ToolConfig(
            function_calling_config=types.FunctionCallingConfig(
                mode=types.FunctionCallingConfigMode.ANY, allowed_function_names=["a"]
            )
        )
    )
    body = OpenAICompatLLM("sk-x", profile="openai").body("gpt-5-mini", CONTENTS, forced)
    assert body["tool_choice"] == {"type": "function", "function": {"name": "a"}}
    assert "thinking" not in body and body["reasoning_effort"] == "low"


@respx.mock
async def test_parametro_rechazado_se_reintenta_sin_el_y_se_recuerda():
    rechazo = httpx.Response(
        400,
        json={
            "error": {
                "message": "Unsupported value: 'temperature' does not support 0.7 with this model.",
                "type": "invalid_request_error",
                "param": "temperature",
                "code": "unsupported_value",
            }
        },
    )
    route = respx.post(URL).mock(side_effect=[rechazo, completion(), completion()])
    llm = OpenAICompatLLM("sk-x", profile="openai")
    r = await llm.generate(model="gpt-4.1-nuevo", contents=CONTENTS, config=cfg())
    assert r.candidates[0].content.parts[0].text == "listo"
    bodies = [json.loads(c.request.content) for c in route.calls]
    assert "temperature" in bodies[0] and "temperature" not in bodies[1]
    assert route.calls[0].request.headers["authorization"] == "Bearer sk-x"
    await llm.generate(model="gpt-4.1-nuevo", contents=CONTENTS, config=cfg())
    assert "temperature" not in json.loads(route.calls[2].request.content)
    meta = r.usage_metadata
    assert (meta.prompt_token_count, meta.candidates_token_count) == (40, 8)
    assert (meta.thoughts_token_count, meta.cached_content_token_count) == (4, 16)


@pytest.mark.parametrize(
    ("status", "kind"),
    [(401, "auth"), (403, "auth"), (402, "rate_limit"), (429, "rate_limit"), (503, "server")],
)
@respx.mock
async def test_errores_de_disponibilidad(status, kind):
    respx.post(URL).mock(
        return_value=httpx.Response(status, json={"error": {"message": "Incorrect API key sk-x"}})
    )
    with pytest.raises(ProviderError) as err:
        await OpenAICompatLLM("sk-x", profile="openai").generate(
            model="gpt-5-mini", contents=CONTENTS, config=cfg()
        )
    assert err.value.kind == kind and "sk-x" not in str(err.value)


@respx.mock
async def test_400_de_formato_es_bad_request_y_no_se_reintenta():
    route = respx.post(URL).mock(
        return_value=httpx.Response(
            400, json={"error": {"message": "Invalid 'messages[2].tool_call_id'", "param": None}}
        )
    )
    with pytest.raises(ProviderError) as err:
        await OpenAICompatLLM("sk-x", profile="openai").generate(
            model="gpt-5-mini", contents=CONTENTS, config=cfg()
        )
    assert err.value.kind == "bad_request" and route.call_count == 1
