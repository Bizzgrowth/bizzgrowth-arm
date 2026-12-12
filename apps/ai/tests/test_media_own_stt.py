"""Transcripción propia (servicio `stt`) como primer eslabón de las notas de voz e imágenes
con DeepSeek (`deepseek-flash`) como primer proveedor capaz. Todo con respuestas simuladas."""

import base64
import json
import logging
from types import SimpleNamespace

import httpx
import respx
from conftest import TOKEN, make_settings
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from multimodal import understanding as media
from multimodal.media_prompts import TRANSCRIBE_PROMPT
from multimodal.understanding import media_links

AUTH = {"X-Internal-Token": TOKEN}
B64 = base64.b64encode(b"OggS-nota-de-voz").decode()
STT = "http://stt.test:4400"
STT_TRANSCRIBE = f"{STT}/transcribe"
OPENAI_AUDIO = "https://api.openai.com/v1/audio/transcriptions"
DEEPSEEK = "https://api.deepseek.com/chat/completions"


def chain(*providers: str) -> dict:
    return {
        "chain": [
            {"provider": p, "model": f"{p}-m", "api_key": f"clave-{p}-1234"} for p in providers
        ]
    }


def use(**kw):
    settings = make_settings(**kw)
    app.dependency_overrides[get_settings] = lambda: settings
    return settings


def client() -> TestClient:
    app.dependency_overrides.clear()
    return TestClient(app, raise_server_exceptions=False)


def stt_ok(text: str, model: str = "large-v3-turbo") -> httpx.Response:
    return httpx.Response(200, json={"success": True, "data": {"text": text, "model": model}})


class FakeGemini:
    def __init__(self, text: str) -> None:
        self.text, self.calls = text, []

    async def generate(self, *, model, contents, config):
        self.calls.append({"model": model, "parts": contents[0].parts})
        return SimpleNamespace(
            text=self.text,
            usage_metadata=SimpleNamespace(prompt_token_count=500, candidates_token_count=30),
        )


def link(provider: str) -> SimpleNamespace:
    return SimpleNamespace(provider=provider, model=f"{provider}-texto", api_key=f"k-{provider}-99")


# ------------------------------------------------------------------ orden de la cadena


def test_la_transcripcion_propia_va_primero_y_no_quita_respaldos() -> None:
    s = make_settings(stt_url=STT, openai_api_key="o-key")
    links = media_links("audio", [link("deepseek"), link("openai")], s)
    # Detrás, los mismos 3 respaldos de siempre (la cadena y las claves del servidor).
    assert [x.provider for x in links] == ["propio", "openai", "gemini", "openai"]
    own = links[0]
    assert own.base_url == STT and own.timeout == s.stt_timeout_seconds
    assert own.api_key == TOKEN and TOKEN not in repr(own)
    # «Solo propio»: el audio nunca sale del servidor.
    assert [x.provider for x in media_links("audio", None, s, "own_only")] == ["propio"]
    # «Proveedores de IA»: sin la propia.
    assert [x.provider for x in media_links("audio", None, s, "cloud")] == ["gemini", "openai"]
    # Sin STT_URL: como antes (y «solo propio» se queda sin nadie → respuesta honesta).
    sin = make_settings()
    assert [x.provider for x in media_links("audio", None, sin)] == ["gemini"]
    assert media_links("audio", None, sin, "own_only") == []
    # Nunca aplica a imágenes ni documentos.
    assert all(x.provider != "propio" for x in media_links("image", None, s))


def test_imagenes_primero_deepseek_con_su_modelo_con_vision() -> None:
    s = make_settings(google_api_key="g-key", openai_api_key="o-key")
    links = media_links("image", [link("deepseek")], s)
    assert [(x.provider, x.model) for x in links] == [
        ("deepseek", "deepseek-flash"),
        ("gemini", s.model_utility),
        ("openai", media.OPENAI_VISION_MODEL),
    ]
    # La clave de DeepSeek del servidor (AI_PROVIDER=deepseek) también sirve para imágenes.
    env = make_settings(
        google_api_key=None, ai_provider="deepseek", deepseek_api_key="d-key", ai_fallback=""
    )
    assert [(x.provider, x.model) for x in media_links("image", None, env)] == [
        ("deepseek", "deepseek-flash")
    ]


# ------------------------------------------------------------------------------- audio


@respx.mock
def test_transcribe_con_el_servicio_propio_gratis(caplog) -> None:
    c = client()
    use(stt_url=STT)
    ruta = respx.post(STT_TRANSCRIBE).mock(
        return_value=stt_ok("Quiero visitarlo el sábado a las [¿diez?]")
    )
    with caplog.at_level(logging.INFO):
        r = c.post(
            "/media/transcribe",
            json={
                "audio_base64": B64,
                "mime_type": "audio/ogg; codecs=opus",
                "vocabulary": ["Medellín", "Laureles", "medellín", "[x]"],
                "llm": chain("deepseek"),
            },
            headers=AUTH,
        )
    data = r.json()["data"]
    assert data["text"] == "Quiero visitarlo el sábado a las [¿diez?]"
    assert data["usage"] | {"attempts": []} == {
        "provider": "propio",
        "model": "large-v3-turbo",
        "tokens_in": 0,
        "tokens_out": 0,
        "attempts": [],
    }
    req = ruta.calls[0].request
    assert req.headers["X-Internal-Token"] == TOKEN
    body = json.loads(req.content)
    assert body["vocabulary"] == ["Medellín", "Laureles", "x"]
    assert body["mime_type"] == "audio/ogg" and base64.b64decode(body["audio_base64"])
    assert "sábado" not in caplog.text


@respx.mock
def test_si_el_propio_esta_ocupado_o_caido_sigue_la_cadena(monkeypatch) -> None:
    c = client()
    use(stt_url=STT, google_api_key=None)
    respx.post(STT_TRANSCRIBE).mock(
        return_value=httpx.Response(503, json={"success": False, "error": {"code": "BUSY"}})
    )
    respx.post(OPENAI_AUDIO).mock(
        return_value=httpx.Response(200, json={"text": "¿sigue disponible?"})
    )
    r = c.post(
        "/media/transcribe",
        json={"audio_base64": B64, "llm": chain("openai"), "vocabulary": ["Envigado"]},
        headers=AUTH,
    )
    usage = r.json()["data"]["usage"]
    assert r.json()["data"]["text"] == "¿sigue disponible?"
    assert [(a["provider"], a["ok"], a["error"]) for a in usage["attempts"]] == [
        ("propio", False, "server"),
        ("openai", True, None),
    ]
    # La pista de OpenAI también lleva el vocabulario de los datos.
    assert b"Envigado" in respx.calls[-1].request.content
    # Apagado (sin red) también sigue.
    respx.post(STT_TRANSCRIBE).mock(side_effect=httpx.ConnectError("no hay nadie"))
    r = c.post(
        "/media/transcribe", json={"audio_base64": B64, "llm": chain("openai")}, headers=AUTH
    )
    assert r.json()["data"]["usage"]["attempts"][0]["error"] == "network"


@respx.mock
def test_si_el_propio_no_entendio_nada_prueba_el_respaldo(monkeypatch) -> None:
    c = client()
    use(stt_url=STT)
    respx.post(STT_TRANSCRIBE).mock(return_value=stt_ok(""))
    fake = FakeGemini("Hola, ¿me regala el precio?")
    monkeypatch.setattr(media, "client_for", lambda provider, key, base_url=None: fake)
    r = c.post(
        "/media/transcribe", json={"audio_base64": B64, "vocabulary": ["Cali"]}, headers=AUTH
    )
    attempts = r.json()["data"]["usage"]["attempts"]
    assert [(a["provider"], a["error"]) for a in attempts] == [
        ("propio", "empty"),
        ("gemini", None),
    ]
    # Gemini recibe el mismo vocabulario y la instrucción de marcar lo dudoso.
    prompt = fake.calls[0]["parts"][0].text
    assert prompt.startswith(TRANSCRIBE_PROMPT) and "Cali" in prompt
    assert "[no se entiende]" in TRANSCRIBE_PROMPT and "[¿palabra?]" in TRANSCRIBE_PROMPT


@respx.mock
def test_solo_propio_nunca_manda_el_audio_afuera(monkeypatch) -> None:
    c = client()
    use(stt_url=STT)
    respx.post(STT_TRANSCRIBE).mock(return_value=stt_ok(""))
    fake = FakeGemini("no debería llamarse")
    monkeypatch.setattr(media, "client_for", lambda provider, key, base_url=None: fake)
    r = c.post(
        "/media/transcribe",
        json={"audio_base64": B64, "transcriber": "own_only", "llm": chain("gemini")},
        headers=AUTH,
    )
    assert r.status_code == 502 and fake.calls == []
    r = c.post("/media/transcribe", json={"audio_base64": B64, "transcriber": "otro"}, headers=AUTH)
    assert r.status_code == 422


# ----------------------------------------------------------------------------- imágenes


@respx.mock
def test_imagen_con_deepseek_formato_de_la_guia_de_vision() -> None:
    c = client()
    use(google_api_key=None)
    ruta = respx.post(DEEPSEEK).mock(
        return_value=httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"content": "Captura de un anuncio: apartamento en venta."}}
                ],
                "usage": {"prompt_tokens": 700, "completion_tokens": 15},
            },
        )
    )
    r = c.post(
        "/media/describe",
        json={"image_base64": B64, "mime_type": "image/png", "llm": chain("deepseek")},
        headers=AUTH,
    )
    data = r.json()["data"]
    assert data["description"] == "Captura de un anuncio: apartamento en venta."
    assert data["usage"]["provider"] == "deepseek" and data["usage"]["model"] == "deepseek-flash"
    body = json.loads(ruta.calls[0].request.content)
    assert body["model"] == "deepseek-flash" and body["max_tokens"] == 1500
    content = body["messages"][0]["content"]
    assert content[0]["type"] == "text"
    assert content[1] == {
        "type": "image_url",
        "image_url": {"url": f"data:image/png;base64,{B64}"},
    }
    assert ruta.calls[0].request.headers["Authorization"] == "Bearer clave-deepseek-1234"


@respx.mock
def test_deepseek_sin_texto_por_tope_queda_en_el_registro_y_va_al_respaldo(
    monkeypatch, caplog
) -> None:
    """2026-12-06: el razonamiento se comía el tope y volvía vacío, sin rastro en el registro."""
    c = client()
    use()
    respx.post(DEEPSEEK).mock(
        return_value=httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": ""}, "finish_reason": "length"}],
                "usage": {"prompt_tokens": 700, "completion_tokens": 1500},
            },
        )
    )
    fake = FakeGemini("Sala con piso de madera.")
    monkeypatch.setattr(media, "client_for", lambda provider, key, base_url=None: fake)
    with caplog.at_level("WARNING"):
        r = c.post(
            "/media/describe", json={"image_base64": B64, "llm": chain("deepseek")}, headers=AUTH
        )
    assert r.json()["data"]["description"] == "Sala con piso de madera."
    assert "volvió sin texto (finish=length, salida=1500 tokens)" in caplog.text


@respx.mock
def test_si_deepseek_falla_la_imagen_va_al_respaldo(monkeypatch) -> None:
    c = client()
    use()
    respx.post(DEEPSEEK).mock(return_value=httpx.Response(400, json={"error": "x"}))
    fake = FakeGemini("Sala con piso de madera.")
    monkeypatch.setattr(media, "client_for", lambda provider, key, base_url=None: fake)
    r = c.post(
        "/media/describe", json={"image_base64": B64, "llm": chain("deepseek")}, headers=AUTH
    )
    attempts = r.json()["data"]["usage"]["attempts"]
    assert r.json()["data"]["description"] == "Sala con piso de madera."
    assert [(a["provider"], a["error"]) for a in attempts] == [
        ("deepseek", "bad_request"),
        ("gemini", None),
    ]
