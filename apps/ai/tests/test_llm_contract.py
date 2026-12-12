"""Contrato `llm` (cadena de la petición) vs. configuración por entorno, memoria y salud."""

import json

import httpx
import pytest
import respx
from conftest import TOKEN, make_payload, make_settings
from fastapi.testclient import TestClient

from agent.providers.anthropic import ANTHROPIC_BASE_URL
from agent.providers.openai_compat import DEEPSEEK_BASE_URL, OPENAI_BASE_URL
from agent.providers.pool import clear_pool
from app.config import Settings, get_settings
from app.main import app
from app.schemas import AgentRunIn

AUTH = {"X-Internal-Token": TOKEN}
DS_URL = f"{DEEPSEEK_BASE_URL}/chat/completions"
OA_URL = f"{OPENAI_BASE_URL}/chat/completions"
AN_URL = f"{ANTHROPIC_BASE_URL}/messages"


@pytest.fixture
def client():
    app.dependency_overrides.clear()
    clear_pool()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()
    clear_pool()


def use(**kw):
    settings = make_settings(**kw)
    app.dependency_overrides[get_settings] = lambda: settings
    return settings


def body(**kw) -> dict:
    return json.loads(make_payload().model_dump_json()) | kw


def chat(text: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"role": "assistant", "content": text}}],
            "usage": {"prompt_tokens": 11, "completion_tokens": 4},
        },
    )


def an_text(text: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "content": [{"type": "text", "text": text}],
            "usage": {"input_tokens": 9, "output_tokens": 2},
        },
    )


CHAIN = {
    "chain": [
        {"provider": "openai", "model": "gpt-5-mini", "api_key": "sk-tenant-oa", "base_url": None},
        {"provider": "anthropic", "model": "claude-haiku-5-5", "api_key": "sk-ant-tenant"},
    ]
}


@respx.mock
def test_sin_llm_se_usa_el_proveedor_del_entorno(client):
    use(ai_provider="deepseek", deepseek_api_key="sk-env-ds", google_api_key=None)
    route = respx.post(DS_URL).mock(return_value=chat("Hola desde el entorno"))
    for extra in ({}, {"llm": None}):
        res = client.post("/agent/run", json=body(**extra), headers=AUTH)
        assert res.status_code == 200, res.text
        data = res.json()["data"]
        assert data["reply_text"] == "Hola desde el entorno"
        u = data["usage"]
        assert u["provider"] == "deepseek" and u["model"] == "deepseek-flash"
        assert [(a["provider"], a["ok"]) for a in u["attempts"]] == [("deepseek", True)]
    assert route.calls.last.request.headers["authorization"] == "Bearer sk-env-ds"


@respx.mock
def test_la_cadena_de_la_peticion_gana_y_respalda_sin_claves_en_el_entorno(client):
    use(google_api_key=None)  # sin proveedor por entorno: igual responde con la cadena
    oa = respx.post(OA_URL).mock(return_value=httpx.Response(503, json={"error": {"message": "x"}}))
    an = respx.post(AN_URL).mock(return_value=an_text("Hola desde Anthropic"))
    res = client.post("/agent/run", json=body(llm=CHAIN), headers=AUTH)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["reply_text"] == "Hola desde Anthropic" and data["fallback"] is False
    u = data["usage"]
    assert u["provider"] == "anthropic" and u["model"] == "claude-haiku-5-5"
    assert u["attempts"] == [
        {
            "provider": "openai",
            "model": "gpt-5-mini",
            "ok": False,
            "error": "server",
            "rounds": 0,
            "tokens_in": 0,
            "tokens_out": 0,
            "tokens_thought": 0,
            "tokens_cached": 0,
        },
        {
            "provider": "anthropic",
            "model": "claude-haiku-5-5",
            "ok": True,
            "error": None,
            "rounds": 1,
            "tokens_in": 9,
            "tokens_out": 2,
            "tokens_thought": 0,
            "tokens_cached": 0,
        },
    ]
    assert oa.calls.last.request.headers["authorization"] == "Bearer sk-tenant-oa"
    assert an.calls.last.request.headers["x-api-key"] == "sk-ant-tenant"
    assert "sk-tenant-oa" not in res.text and "sk-ant-tenant" not in res.text


def test_sin_entorno_ni_cadena_sigue_siendo_503(client):
    use(google_api_key=None)
    res = client.post("/agent/run", json=body(), headers=AUTH)
    assert res.status_code == 503 and res.json()["error"]["code"] == "AI_NOT_CONFIGURED"


@pytest.mark.parametrize(
    "bad",
    [
        {"chain": []},
        {"chain": [CHAIN["chain"][0]] * 5},
        {"chain": [{"provider": "mistral", "model": "m", "api_key": "k"}]},
        {"chain": [{**CHAIN["chain"][0], "base_url": "http://169.254.169.254/v1"}]},
        {"chain": [{**CHAIN["chain"][0], "api_key": ""}]},
    ],
)
def test_cadena_ilegible_se_ignora_con_aviso_y_sin_filtrar_la_clave(bad):
    data = body(llm=bad)
    parsed = AgentRunIn.model_validate(data)
    assert parsed.llm is None
    assert any(w.startswith("llm ilegible") for w in parsed.input_warnings)
    assert "sk-tenant-oa" not in " ".join(parsed.input_warnings)


def test_eslabon_valido_y_su_repr_sin_clave():
    parsed = AgentRunIn.model_validate(
        body(llm={"chain": [{**CHAIN["chain"][0], "base_url": "https://proxy.test/v1"}]})
    )
    link = parsed.llm.chain[0]
    assert link.base_url == "https://proxy.test/v1" and "sk-tenant-oa" not in repr(parsed)


@respx.mock
def test_memoria_usa_la_misma_cadena(client):
    use(google_api_key=None)
    respx.post(OA_URL).mock(return_value=httpx.Response(429, json={"error": {"message": "x"}}))
    respx.post(AN_URL).mock(
        return_value=an_text('{"summary": "Busca apartamento en Laureles.", "profile": {}}')
    )
    payload = {
        "tenant": {"id": make_payload().tenant.id, "name": "Demo"},
        "messages": [{"role": "user", "content": "busco apartamento en Laureles"}],
        "llm": CHAIN,
    }
    res = client.post("/memory/summarize", json=payload, headers=AUTH)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["summary"] == "Busca apartamento en Laureles." and data["fallback"] is False
    assert data["usage"]["provider"] == "anthropic"
    assert [a["error"] for a in data["usage"]["attempts"]] == ["rate_limit", None]


@respx.mock
def test_memoria_por_entorno_con_todos_caidos_conserva_lo_anterior(client):
    use(ai_provider="deepseek", deepseek_api_key="sk-env-ds", google_api_key=None)
    respx.post(DS_URL).mock(return_value=httpx.Response(503, json={"error": {"message": "x"}}))
    payload = {
        "tenant": {"id": make_payload().tenant.id},
        "previous_summary": "Quiere comprar.",
        "messages": [{"role": "user", "content": "en Envigado"}],
    }
    data = client.post("/memory/summarize", json=payload, headers=AUTH).json()["data"]
    assert data["fallback"] is True and "Quiere comprar." in data["summary"]
    assert data["usage"]["provider"] == "" and data["usage"]["attempts"][0]["error"] == "server"


def test_salud_informa_proveedores_y_cadena_sin_secretos(client):
    use(
        ai_provider="deepseek",
        deepseek_api_key="sk-env-ds",
        anthropic_api_key="sk-ant-env",
        ai_fallback="gemini,anthropic:claude-sonnet-5-5,openai",
    )
    res = client.get("/health")
    data = res.json()["data"]
    assert data["providers"] == {
        "gemini": True,
        "deepseek": True,
        "openai": False,
        "anthropic": True,
    }
    # openai se omite (sin clave); cada eslabón con su modelo.
    assert data["chain"] == [
        "deepseek:deepseek-flash",
        "gemini:gemini-3.1-flash-lite",
        "anthropic:claude-sonnet-5-5",
    ]
    assert "sk-env-ds" not in res.text and "sk-ant-env" not in res.text and "g-key" not in res.text


def test_ai_fallback_valida_proveedores_y_modelo_por_defecto():
    base = {"_env_file": None, "ai_internal_token": "t" * 20}
    s = Settings(**base, ai_provider="anthropic", anthropic_api_key="k")
    assert s.model_agent == "claude-haiku-5-5" and s.memory_model == "claude-haiku-5-5"
    assert s.env_chain(memory=True) == [("anthropic", "claude-haiku-5-5", "k")]
    g = Settings(**base, google_api_key="g", model_utility="gemini-util", openai_api_key="o")
    assert g.env_chain(memory=True)[0] == ("gemini", "gemini-util", "g")
    g2 = Settings(**base, google_api_key="g", openai_api_key="o", ai_fallback="openai")
    assert [p for p, _, _ in g2.env_chain()] == ["gemini", "openai"]
    with pytest.raises(ValueError, match="AI_FALLBACK"):
        Settings(**base, ai_fallback="gemini,mistral")
