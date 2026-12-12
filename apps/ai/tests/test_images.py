"""Imágenes con IA del copiloto (`/images/*`): formatos, cadena de modelos, bloqueos."""

from __future__ import annotations

import base64
import io
from types import SimpleNamespace
from typing import Any

import pytest
from conftest import TOKEN, make_settings
from fastapi.testclient import TestClient
from PIL import Image

from app.config import get_settings
from app.main import app
from images import formats, service
from images.service import ImageBlocked, ImageUnavailable, Picture, Request, generate

AUTH = {"X-Internal-Token": TOKEN}


def png(w: int, h: int, color: tuple[int, int, int] = (200, 180, 160)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), color).save(out, format="PNG")
    return out.getvalue()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


@pytest.fixture
def client():
    app.dependency_overrides.clear()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


def use(**kw: Any) -> None:
    settings = make_settings(**kw)
    app.dependency_overrides[get_settings] = lambda: settings


# --- formatos ---------------------------------------------------------------------------------


def test_relacion_mas_cercana():
    assert formats.closest_ratio(4000, 3000) == "4:3"
    assert formats.closest_ratio(1080, 1920) == "9:16"
    assert formats.closest_ratio(1000, 1000) == "1:1"
    # 5:3 no existe: el más cercano.
    assert formats.closest_ratio(500, 300) in {"16:9", "3:2"}


def test_formatos_extremos_solo_en_nano_banana_2_1():
    assert formats.ratio_for_model("4:1", "gemini-nano-banana-2.1") == "4:1"
    assert formats.ratio_for_model("4:1", "gemini-3.1-flash-lite-image") == "21:9"
    assert formats.ratio_for_model("9:16", "gemini-3.1-flash-lite-image") == "9:16"


def test_recorte_centrado_sin_ia():
    data, w, h = formats.center_crop(png(1600, 1200), "9:16")
    assert abs(w / h - 9 / 16) < 0.01
    assert formats.image_size(data) == (w, h)


# --- servicio con un cliente de Gemini simulado ---------------------------------------------------


class FakeModels:
    def __init__(self, answers: dict[str, Any]) -> None:
        self.answers = answers
        self.calls: list[dict[str, Any]] = []

    async def generate_content(self, *, model: str, contents: Any, config: Any) -> Any:
        self.calls.append({"model": model, "contents": contents, "config": config})
        ans = self.answers[model]
        if isinstance(ans, Exception):
            raise ans
        return ans


def image_resp(data: bytes, *, tokens_out: int = 1120, thoughts: int = 40) -> Any:
    part = SimpleNamespace(inline_data=SimpleNamespace(data=data, mime_type="image/png"))
    return SimpleNamespace(
        candidates=[SimpleNamespace(finish_reason="STOP", content=SimpleNamespace(parts=[part]))],
        usage_metadata=SimpleNamespace(
            prompt_token_count=600, candidates_token_count=tokens_out, thoughts_token_count=thoughts
        ),
        prompt_feedback=None,
    )


def blocked_resp() -> Any:
    return SimpleNamespace(
        candidates=[SimpleNamespace(finish_reason="IMAGE_SAFETY", content=None)],
        usage_metadata=SimpleNamespace(
            prompt_token_count=600, candidates_token_count=0, thoughts_token_count=0
        ),
        prompt_feedback=None,
    )


def with_fake(monkeypatch: pytest.MonkeyPatch, answers: dict[str, Any]) -> FakeModels:
    models = FakeModels(answers)
    fake_client = SimpleNamespace(aio=SimpleNamespace(models=models))
    monkeypatch.setattr(service, "_client", lambda _key: fake_client)
    return models


def req(**kw: Any) -> Request:
    base: dict[str, Any] = {
        "mode": "edit",
        "instruction": "ilumina la sala",
        "images": [Picture(png(1200, 900), "image/png")],
        "aspect_ratio": None,
        "fit": None,
        "format_only": False,
        "image_size": "1K",
        "context": None,
        "models": ["gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"],
        "api_key": "k",
    }
    base.update(kw)
    return Request(**base)


async def test_editar_conserva_el_formato_original(monkeypatch):
    models = with_fake(monkeypatch, {"gemini-nano-banana-2.1": image_resp(png(1200, 896))})
    out = await generate(req())
    assert out.aspect_ratio == "4:3"
    assert models.calls[0]["config"].image_config.aspect_ratio == "4:3"
    assert models.calls[0]["config"].image_config.image_size == "1K"
    assert models.calls[0]["config"].response_modalities == ["IMAGE"]
    assert out.tokens_out == 1160 and out.tokens_thought == 40
    assert (out.width, out.height) == (1200, 896)


async def test_otro_formato_completando_bordes(monkeypatch):
    models = with_fake(monkeypatch, {"gemini-nano-banana-2.1": image_resp(png(768, 1376))})
    out = await generate(req(aspect_ratio="9:16", fit="extend"))
    assert out.aspect_ratio == "9:16"
    text = models.calls[0]["contents"][0].parts[-1].text
    assert "COMPLETANDO" in text


async def test_solo_recortar_no_llama_al_modelo(monkeypatch):
    models = with_fake(monkeypatch, {})
    out = await generate(req(aspect_ratio="1:1", fit="crop", format_only=True))
    assert models.calls == []
    assert out.model == "recorte" and out.tokens_out == 0
    assert out.width == out.height


async def test_respaldo_si_el_principal_falla(monkeypatch):
    models = with_fake(
        monkeypatch,
        {
            "gemini-nano-banana-2.1": RuntimeError("404"),
            "gemini-3.1-flash-lite-image": image_resp(png(1200, 896)),
        },
    )
    out = await generate(req())
    assert out.model == "gemini-3.1-flash-lite-image"
    assert [c["model"] for c in models.calls] == [
        "gemini-nano-banana-2.1",
        "gemini-3.1-flash-lite-image",
    ]
    assert out.attempts[0]["error"] == "RuntimeError"


async def test_bloqueo_de_seguridad_no_prueba_otro_modelo(monkeypatch):
    models = with_fake(monkeypatch, {"gemini-nano-banana-2.1": blocked_resp()})
    with pytest.raises(ImageBlocked):
        await generate(req())
    assert len(models.calls) == 1


async def test_ningun_modelo_responde(monkeypatch):
    with_fake(
        monkeypatch,
        {
            "gemini-nano-banana-2.1": RuntimeError("x"),
            "gemini-3.1-flash-lite-image": RuntimeError("y"),
        },
    )
    with pytest.raises(ImageUnavailable):
        await generate(req())


async def test_crear_lleva_las_referencias_y_el_dato(monkeypatch):
    models = with_fake(monkeypatch, {"gemini-nano-banana-2.1": image_resp(png(928, 1152))})
    pics = [Picture(png(400, 300), "image/png"), Picture(png(400, 300), "image/png")]
    out = await generate(
        req(mode="create", images=pics, aspect_ratio="4:5", context="Apto 101 · Chapinero")
    )
    parts = models.calls[0]["contents"][0].parts
    assert len(parts) == 3
    assert "Apto 101" in parts[-1].text and "referencia" in parts[-1].text
    assert out.aspect_ratio == "4:5"


# --- rutas ---------------------------------------------------------------------------------------


def test_ruta_protegida(client):
    use()
    assert client.post("/images/generate", json={}).status_code == 401


def test_ruta_simulada_editar(client):
    use(ai_fake_mode=True)
    r = client.post(
        "/images/generate",
        headers=AUTH,
        json={
            "mode": "edit",
            "instruction": "más luz",
            "images": [{"data_base64": b64(png(1600, 1200)), "mime_type": "image/png"}],
        },
    )
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["aspect_ratio"] == "4:3"
    assert (data["width"], data["height"]) == (1200, 896)
    assert data["usage"]["tokens_out"] == 1120


def test_ruta_simulada_bloqueo(client):
    use(ai_fake_mode=True)
    r = client.post(
        "/images/generate",
        headers=AUTH,
        json={"mode": "create", "instruction": "BLOQUEO_SIMULADO", "aspect_ratio": "1:1"},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "IMAGE_BLOCKED"


def test_editar_sin_foto_es_invalido(client):
    use(ai_fake_mode=True)
    r = client.post("/images/generate", headers=AUTH, json={"mode": "edit", "instruction": "x"})
    assert r.status_code == 422


def test_sin_clave_no_configurado(client):
    use(google_api_key=None)
    r = client.post(
        "/images/generate",
        headers=AUTH,
        json={"mode": "create", "instruction": "una sala", "aspect_ratio": "1:1"},
    )
    assert r.status_code == 503


def test_analizar_simulado(client):
    use(ai_fake_mode=True)
    r = client.post(
        "/images/analyze",
        headers=AUTH,
        json={
            "image": {"data_base64": b64(png(400, 300)), "mime_type": "image/png"},
            "question": "¿sirve de portada?",
        },
    )
    assert r.status_code == 200
    assert "simulado" in r.json()["data"]["text"]


def test_mosaico_numerado_y_pdf(client):
    use()
    photos = [
        {
            "data_base64": b64(png(400, 300, (i * 20, 100, 150))),
            "mime_type": "image/png",
            "position": i,
        }
        for i in range(1, 8)
    ]
    r = client.post(
        "/images/contact-sheet", headers=AUTH, json={"photos": photos, "title": "Mirador"}
    )
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    img = Image.open(io.BytesIO(base64.b64decode(data["data_base64"])))
    assert img.format == "JPEG" and (img.width, img.height) == (data["width"], data["height"])
    r = client.post(
        "/images/contact-sheet",
        headers=AUTH,
        json={"photos": photos[:2], "title": "Mirador", "format": "pdf"},
    )
    assert r.status_code == 200
    assert base64.b64decode(r.json()["data"]["data_base64"]).startswith(b"%PDF")


def test_mosaico_pone_cada_numero_en_su_celda():
    from images.sheet import CELL, GAP, HEADER, contact_sheet

    photos = [(n, png(300, 300, (255, 255, 255))) for n in (1, 2, 3, 4)]
    jpeg, w, _h = contact_sheet(photos, "x")
    sheet = Image.open(io.BytesIO(jpeg)).convert("RGB")
    cols = (w - GAP) // (CELL + GAP)
    for i in range(4):
        x = GAP + (i % cols) * (CELL + GAP)
        y = HEADER + GAP + (i // cols) * (CELL + GAP)
        # La insignia (fondo oscuro) está en la esquina de SU celda.
        assert sheet.getpixel((x + 12, y + 12))[0] < 60
