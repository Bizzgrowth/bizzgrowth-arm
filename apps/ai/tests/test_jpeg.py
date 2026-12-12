"""Conversión a JPEG para Instagram: `/media/to-jpeg` y `multimodal.jpeg`."""

import base64
import io

import pytest
from conftest import TOKEN, make_settings
from fastapi.testclient import TestClient
from PIL import Image

from app.config import get_settings
from app.main import app
from multimodal.jpeg import JpegError, to_jpeg

AUTH = {"X-Internal-Token": TOKEN}


def _webp(size=(2000, 1000), mode="RGB", color=(200, 30, 30, 255)) -> bytes:
    img = Image.new(mode, size, color[: len(mode)])
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=80)
    return out.getvalue()


@pytest.fixture
def client():
    settings = make_settings()
    app.dependency_overrides[get_settings] = lambda: settings
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


def test_webp_a_jpeg_reduce_sin_agrandar_y_sin_metadatos():
    jpeg, w, h = to_jpeg(_webp((2000, 1000)), max_side=1440)
    assert jpeg[:3] == b"\xff\xd8\xff"
    assert (w, h) == (1440, 720)
    img = Image.open(io.BytesIO(jpeg))
    assert img.format == "JPEG"
    assert "exif" not in img.info
    small, w2, h2 = to_jpeg(_webp((640, 480)), max_side=1440)
    assert (w2, h2) == (640, 480)
    assert len(small) < len(jpeg)


def test_transparencia_sobre_blanco():
    jpeg, _, _ = to_jpeg(_webp((100, 100), mode="RGBA", color=(0, 0, 0, 0)))
    px = Image.open(io.BytesIO(jpeg)).convert("RGB").getpixel((50, 50))
    assert all(c > 240 for c in px)


def test_bytes_que_no_son_imagen():
    with pytest.raises(JpegError):
        to_jpeg(b"esto no es una imagen")


def test_endpoint_convierte_y_funciona_sin_clave_de_ia(client):
    res = client.post(
        "/media/to-jpeg",
        json={"image_base64": base64.b64encode(_webp()).decode()},
        headers=AUTH,
    )
    assert res.status_code == 200
    data = res.json()["data"]
    raw = base64.b64decode(data["jpeg_base64"])
    assert raw[:3] == b"\xff\xd8\xff"
    assert (data["width"], data["height"]) == (1440, 720)
    assert data["size_bytes"] == len(raw)


def test_endpoint_imagen_invalida_422(client):
    res = client.post(
        "/media/to-jpeg",
        json={"image_base64": base64.b64encode(b"nada").decode()},
        headers=AUTH,
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "INVALID_IMAGE"
