"""Endpoints HTTP: autenticación, 503 sin configurar, modo simulado y utilidades."""

import base64
import json

import httpx
import pytest
import respx
from conftest import (
    GW,
    LEAD_ID,
    PROP_A,
    PROP_B,
    TOKEN,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)
from fastapi.testclient import TestClient

from app.config import get_settings
from app.deps import get_gateway_factory, get_llm, get_utility
from app.main import app
from multimodal.utility import ExtractionError
from tools.gateway import GatewayClient

AUTH = {"X-Internal-Token": TOKEN}
PROTECTED_POST = [
    "/agent/run",
    "/media/transcribe",
    "/media/describe",
    "/media/to-jpeg",
    "/extract-property",
    "/generate-bot-prompt",
    "/embeddings",
    "/chunk",
]


@pytest.fixture
def client():
    app.dependency_overrides.clear()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


def use(**settings_kw):
    settings = make_settings(**settings_kw)
    app.dependency_overrides[get_settings] = lambda: settings
    return settings


def payload_json(**kw) -> dict:
    return json.loads(make_payload(**kw).model_dump_json())


# ------------------------------------------------------------------------- auth


@pytest.mark.parametrize("path", PROTECTED_POST)
def test_rutas_internas_exigen_token(client, path):
    use()
    assert client.post(path, json={}).status_code == 401
    bad = client.post(path, json={}, headers={"X-Internal-Token": "mal"})
    assert bad.status_code == 401
    body = bad.json()
    assert body == {
        "success": False,
        "error": {"code": "UNAUTHORIZED", "message": "Token interno inválido"},
    }
    # con token válido ya no es 401 (validación 422 u otro estado)
    assert client.post(path, json={}, headers=AUTH).status_code != 401


def test_health_no_requiere_token_ni_expone_secretos(client):
    use(openai_api_key="sk-secreto", google_api_key="g-secreto")
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["ai_configured"] is True and data["integrations"]["gemini"] is True
    assert (
        data["integrations"]["embeddings"] == "openai" and data["integrations"]["gateway"] is True
    )
    raw = res.text
    assert "sk-secreto" not in raw and "g-secreto" not in raw and "svc-key" not in raw


def test_health_sin_google_key_reporta_no_configurado(client):
    use(google_api_key=None)
    data = client.get("/health").json()["data"]
    assert data["ai_configured"] is False and data["integrations"]["gemini"] is False
    assert data["integrations"]["embeddings"] is None


def test_no_hay_docs_ni_debug_ni_claude_chat(client):
    use()
    for path in ("/docs", "/openapi.json", "/debug", "/claude-chat", "/debug/log"):
        assert client.get(path, headers=AUTH).status_code == 404
    assert client.post("/claude-chat", json={}, headers=AUTH).status_code == 404


def test_validacion_devuelve_envoltorio_422(client):
    use()
    res = client.post("/agent/run", json={"tenant": {"id": "no-uuid"}}, headers=AUTH)
    assert res.status_code == 422
    body = res.json()
    assert body["success"] is False and body["error"]["code"] == "VALIDATION_ERROR"


def test_inbound_vacio_es_invalido(client):
    use()
    body = payload_json()
    body["inbound"] = {"text": "  ", "media_descriptions": []}
    res = client.post("/agent/run", json=body, headers=AUTH)
    assert res.status_code == 422


# --------------------------------------------------------------- 503 sin configurar


def test_sin_google_key_agente_y_utilidades_503(client):
    use(google_api_key=None)
    for path, body in [
        ("/agent/run", payload_json()),
        ("/media/transcribe", {"audio_base64": "QQ=="}),
        ("/media/describe", {"image_base64": "QQ=="}),
        ("/extract-property", {"text": "casa"}),
        ("/generate-bot-prompt", {"text": "negocio"}),
        ("/embeddings", {"texts": ["a"]}),
    ]:
        res = client.post(path, json=body, headers=AUTH)
        assert res.status_code == 503, path
        err = res.json()
        assert err["success"] is False and err["error"]["code"] == "AI_NOT_CONFIGURED", path


def test_chunk_funciona_sin_ia(client):
    use(google_api_key=None)
    res = client.post("/chunk", json={"text": "uno.\n\ndos."}, headers=AUTH)
    assert res.status_code == 200


def test_agente_sin_gateway_503(client):
    use(api_internal_url=None)
    res = client.post("/agent/run", json=payload_json(), headers=AUTH)
    assert res.status_code == 503 and res.json()["error"]["code"] == "GATEWAY_NOT_CONFIGURED"


# ------------------------------------------------------------------- /agent/run


@respx.mock
def test_agent_run_extremo_a_extremo(client):
    settings = use()
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {"properties": [prop(PROP_A, "Casa Norte", "R1")], "total": 1},
            },
        )
    )
    respx.post(f"{GW}/update-lead").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"lead_id": LEAD_ID}})
    )
    respx.post(f"{GW}/log-property-views").mock(
        return_value=httpx.Response(201, json={"success": True, "data": {"count": 1}})
    )
    llm = ScriptedLLM(call_resp(("buscar_propiedades", {})), text_resp("🏠 *Casa Norte*\nRef: R1"))
    app.dependency_overrides[get_llm] = lambda: llm
    assert settings.gateway_configured

    res = client.post(
        "/agent/run",
        json=payload_json(inbound={"text": "busco casa", "sender_name": "Juan"}),
        headers=AUTH,
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert set(data) >= {
        "reply_text",
        "media",
        "actions_performed",
        "escalated",
        "context_update",
        "usage",
        "tool_trace",
    }
    # la ficha de UNA propiedad lleva sus fotos (hasta `media_per_property`, 3).
    assert data["media"] == [
        {
            "property_id": PROP_A,
            "urls": [f"https://cdn.test/{PROP_A}/{i}.jpg" for i in range(3)],
            "type": "image",
        }
    ]
    assert data["context_update"]["shown_property_ids"] == [PROP_A]
    assert data["usage"]["model"] == "gemini-3.1-flash-lite"


@respx.mock
def test_gateway_recibe_tenant_y_clave_del_servicio(client):
    use()
    route = respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            200, json={"success": True, "data": {"properties": [], "total": 0}}
        )
    )
    llm = ScriptedLLM(call_resp(("buscar_propiedades", {})), text_resp("Sin resultados"))
    app.dependency_overrides[get_llm] = lambda: llm
    client.post(
        "/agent/run",
        json=payload_json(lead=None, inbound={"text": "hola", "phone": None}),
        headers=AUTH,
    )
    req = route.calls.last.request
    assert req.headers["x-tenant-id"] == make_payload().tenant.id
    assert req.headers["authorization"] == "Bearer svc-key"


# ---------------------------------------------------------------------- fake mode


def test_fake_mode_funciona_sin_claves_ni_gateway(client):
    use(ai_fake_mode=True, google_api_key=None, api_internal_url=None, api_service_key=None)
    assert client.get("/health").json()["data"]["fake_mode"] is True
    res = client.post("/agent/run", json=payload_json(inbound={"text": "hola"}), headers=AUTH)
    assert res.status_code == 200
    data = res.json()["data"]
    assert "modo simulado" in data["reply_text"] and data["usage"]["model"] == "fake"
    # determinista
    again = client.post("/agent/run", json=payload_json(inbound={"text": "hola"}), headers=AUTH)
    assert again.json()["data"] == data


def test_fake_mode_escala_cuando_piden_humano(client):
    use(ai_fake_mode=True, google_api_key=None, api_internal_url=None, api_service_key=None)
    data = client.post(
        "/agent/run",
        json=payload_json(inbound={"text": "quiero hablar con un asesor"}),
        headers=AUTH,
    ).json()["data"]
    assert data["escalated"] is True and "escalation_created" in data["actions_performed"]


ASSISTANT_BLOCK = {
    "schema_version": 1,
    "version": {"id": "ver-3", "number": 3, "mode": "published"},
    "nodes": {"welcome": {"assistant_name": "Sofía"}, "scheduling": {"enabled": False}},
}


def test_agent_run_acepta_el_bloque_del_asistente_y_el_perfil(client):
    """`assistant` (o `assistant_config`) + `tenant_profile`; la respuesta trae uso y versión."""
    use()
    llm = ScriptedLLM(text_resp("¡Hola! Soy Sofía 😊"))
    app.dependency_overrides[get_llm] = lambda: llm
    body = payload_json() | {
        "assistant": ASSISTANT_BLOCK,
        "tenant_profile": {
            "working_hours": {"start": "08:00", "end": "18:00", "days": [1, 2, 3, 4, 5]}
        },
    }
    res = client.post("/agent/run", json=body, headers=AUTH)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["assistant_version"] == {"id": "ver-3", "number": 3, "mode": "published"}
    assert {
        "tokens_thought",
        "tokens_cached",
        "rounds",
        "tool_calls",
        "duration_ms",
        "deadline_hit",
    } <= set(data["usage"])
    system = llm.calls[0]["config"].system_instruction
    assert "Sofía" in system and "No agendas visitas por este chat" in system
    assert "08:00 a 18:00" in system


def test_agent_run_con_bloque_ilegible_responde_y_avisa(client):
    use(ai_fake_mode=True, google_api_key=None, api_internal_url=None, api_service_key=None)
    body = payload_json() | {"assistant_config": {"nodes": ["no", "objeto"]}}
    res = client.post("/agent/run", json=body, headers=AUTH)
    assert res.status_code == 200
    data = res.json()["data"]
    assert "modo simulado" in data["reply_text"]
    assert any("assistant_config ilegible" in w for w in data["warnings"])


def test_agent_run_avisa_valores_desconocidos_de_los_nodos(client):
    use(ai_fake_mode=True, google_api_key=None, api_internal_url=None, api_service_key=None)
    block = {"nodes": {"scheduling": {"required_data": ["full_name", "document_id", "passport"]}}}
    body = payload_json() | {"assistant_config": block}
    data = client.post("/agent/run", json=body, headers=AUTH).json()["data"]
    assert any("scheduling.required_data" in w and "passport" in w for w in data["warnings"])


def test_fake_mode_usa_el_nombre_del_asistente(client):
    use(ai_fake_mode=True, google_api_key=None, api_internal_url=None, api_service_key=None)
    body = payload_json() | {"assistant_config": ASSISTANT_BLOCK}
    data = client.post("/agent/run", json=body, headers=AUTH).json()["data"]
    assert "Soy Sofía, el asistente virtual" in data["reply_text"]
    assert data["assistant_version"]["number"] == 3


@respx.mock
def test_fake_mode_con_gateway_ejecuta_busqueda_real(client):
    use(ai_fake_mode=True, google_api_key=None)
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "properties": [
                        prop(PROP_A, "Casa Norte", "R1"),
                        prop(PROP_B, "Apto Sur", "R2"),
                    ],
                    "total": 2,
                },
            },
        )
    )
    respx.post(f"{GW}/log-property-views").mock(
        return_value=httpx.Response(201, json={"success": True, "data": {}})
    )
    data = client.post(
        "/agent/run", json=payload_json(inbound={"text": "busco apartamento"}), headers=AUTH
    ).json()["data"]
    text = data["reply_text"]
    assert "1. *Casa Norte*" in text and "2. *Apto Sur*" in text and "Dime el número" in text
    assert data["media"] == [] and data["context_update"]["shown_list"]["ids"] == [PROP_A, PROP_B]


def test_fake_mode_utilidades_y_embeddings(client):
    use(ai_fake_mode=True, google_api_key=None)
    b64 = base64.b64encode(b"bytes").decode()
    assert (
        "audio simulado"
        in client.post("/media/transcribe", json={"audio_base64": b64}, headers=AUTH).json()[
            "data"
        ]["text"]
    )
    assert (
        client.post("/media/describe", json={"image_base64": b64}, headers=AUTH).status_code == 200
    )
    ext = client.post(
        "/extract-property", json={"text": "Apto en arriendo 2 hab 1.500.000"}, headers=AUTH
    ).json()["data"]
    assert ext["operation_type"] == "rent" and ext["rent_price"] == 1500000 and ext["bedrooms"] == 2
    bp = client.post(
        "/generate-bot-prompt", json={"text": "vendemos casas", "tenant_name": "Demo"}, headers=AUTH
    ).json()["data"]
    assert "Demo" in bp["bot_prompt"]
    emb = client.post("/embeddings", json={"texts": ["a", "b", "a"]}, headers=AUTH).json()["data"]
    assert emb["dimensions"] == 1536 and all(len(v) == 1536 for v in emb["vectors"])
    assert emb["vectors"][0] == emb["vectors"][2] != emb["vectors"][1]


# ---------------------------------------------------------------- utilidades (mock)


class StubUtility:
    model = "stub"

    async def transcribe_audio(self, audio, mime_type):
        assert audio == b"hola" and mime_type == "audio/ogg; codecs=opus"
        return "texto transcrito"

    async def describe_image(self, image, mime_type, caption):
        assert caption == "mira"
        return "una casa"

    async def extract_property(self, text):
        if "malo" in text:
            raise ExtractionError("x")
        if "caido" in text:
            raise RuntimeError("proveedor")
        return {"title": "Casa", "bedrooms": 3}

    async def generate_bot_prompt(self, text, tenant_name, max_chars):
        assert max_chars == 3000
        return "prompt"


def test_utilidades_con_servicio_simulado(client):
    use()
    app.dependency_overrides[get_utility] = lambda: StubUtility()
    b64 = base64.b64encode(b"hola").decode()
    r = client.post(
        "/media/transcribe",
        json={"audio_base64": b64, "mime_type": "audio/ogg; codecs=opus"},
        headers=AUTH,
    )
    assert r.json() == {"success": True, "data": {"text": "texto transcrito"}}
    r = client.post(
        "/media/describe",
        json={"image_base64": f"data:image/jpeg;base64,{b64}", "caption": "mira"},
        headers=AUTH,
    )
    assert r.json()["data"]["description"] == "una casa"
    r = client.post("/extract-property", json={"text": "casa"}, headers=AUTH)
    assert r.json()["data"] == {"title": "Casa", "bedrooms": 3}
    r = client.post("/generate-bot-prompt", json={"text": "x"}, headers=AUTH)
    assert r.json()["data"] == {"bot_prompt": "prompt", "chars": 6}


def test_errores_de_utilidades(client):
    use()
    app.dependency_overrides[get_utility] = lambda: StubUtility()
    r = client.post("/media/transcribe", json={"audio_base64": "###no-base64###"}, headers=AUTH)
    assert r.status_code == 422 and r.json()["error"]["code"] == "INVALID_BASE64"
    r = client.post("/extract-property", json={"text": "malo"}, headers=AUTH)
    assert r.status_code == 422 and r.json()["error"]["code"] == "EXTRACTION_FAILED"
    r = client.post("/extract-property", json={"text": "caido"}, headers=AUTH)
    assert r.status_code == 502 and r.json()["error"]["code"] == "AI_UPSTREAM_ERROR"
    assert (
        client.post("/extract-property", json={"text": "x" * 10_001}, headers=AUTH).status_code
        == 422
    )
    assert (
        client.post("/generate-bot-prompt", json={"text": "x" * 15_001}, headers=AUTH).status_code
        == 422
    )


def test_chunk_endpoint(client):
    use()
    text = "\n\n".join(f"Párrafo {i}. " + "palabra " * 40 for i in range(10))
    data = client.post(
        "/chunk", json={"text": text, "max_chars": 500, "overlap": 50}, headers=AUTH
    ).json()["data"]
    assert data["count"] == len(data["chunks"]) > 1
    assert all(c["chars"] <= 500 for c in data["chunks"])
    assert [c["index"] for c in data["chunks"]] == list(range(data["count"]))


def test_gateway_factory_usa_ajustes():
    settings = make_settings()
    factory = get_gateway_factory(settings)
    assert factory is not None
    assert isinstance(factory("t"), GatewayClient)
    assert get_gateway_factory(make_settings(api_service_key=None)) is None


def test_variables_vacias_usan_el_valor_por_defecto():
    s = make_settings(model_agent="", embedding_provider="", google_api_key="")
    assert s.model_agent == "gemini-3.1-flash-lite" and s.embedding_provider == "auto"
    assert s.google_api_key is None and s.ai_configured is False


def test_las_perillas_internas_no_se_leen_del_entorno(monkeypatch):
    # 2026-11-22: son constantes (app/constants.py); un .env viejo no las cambia.
    monkeypatch.setenv("MAX_TOOL_ROUNDS", "9")
    monkeypatch.setenv("HISTORY_MAX_MESSAGES", "1")
    s = make_settings()
    assert not hasattr(s, "max_tool_rounds") and not hasattr(s, "history_max_messages")
