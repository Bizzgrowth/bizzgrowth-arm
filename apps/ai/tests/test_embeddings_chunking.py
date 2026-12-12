"""Embeddings (proveedores, dimensión 1536, normalización), chunking y utilidades de texto."""

import math

import httpx
import pytest
import respx
from conftest import make_settings

from app.chunking import chunk_text
from app.embeddings import OPENAI_URL, embed_texts, fake_embedding, l2_normalize
from app.errors import ApiError
from multimodal.utility import (
    ExtractionError,
    clean_bot_prompt,
    fit_to_limit,
    parse_property_json,
)


def test_resolucion_de_proveedor():
    assert make_settings().embedding_provider_resolved == "gemini"
    assert make_settings(openai_api_key="sk").embedding_provider_resolved == "openai"
    assert (
        make_settings(openai_api_key="sk", embedding_provider="gemini").embedding_provider_resolved
        == "gemini"
    )
    assert make_settings(embedding_provider="openai").embedding_provider_resolved is None
    assert make_settings(google_api_key=None).embedding_provider_resolved is None
    assert (
        make_settings(ai_fake_mode=True, google_api_key=None).embedding_provider_resolved == "fake"
    )


def test_fake_embedding_normalizado_y_determinista():
    v = fake_embedding("hola", 1536)
    assert len(v) == 1536 and math.isclose(sum(x * x for x in v), 1.0, rel_tol=1e-9)
    assert v == fake_embedding("hola", 1536) != fake_embedding("adios", 1536)


def test_l2_normalize_vector_cero():
    assert l2_normalize([0.0, 0.0]) == [0.0, 0.0]
    assert l2_normalize([3.0, 4.0]) == [0.6, 0.8]


async def test_sin_proveedor_503():
    with pytest.raises(ApiError) as exc:
        await embed_texts(["a"], make_settings(google_api_key=None))
    assert exc.value.status == 503 and exc.value.code == "AI_NOT_CONFIGURED"


@respx.mock
async def test_openai_pide_1536_dimensiones_y_ordena():
    route = respx.post(OPENAI_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "data": [
                    {"index": 1, "embedding": [0.0] * 1536},
                    {"index": 0, "embedding": [1.0] + [0.0] * 1535},
                ]
            },
        )
    )
    res = await embed_texts(["a", "b"], make_settings(openai_api_key="sk"))
    sent = route.calls.last.request
    assert sent.headers["authorization"] == "Bearer sk"
    assert b'"dimensions":1536' in sent.content.replace(b" ", b"")
    assert res.provider == "openai" and res.vectors[0][0] == 1.0 and res.dimensions == 1536


@respx.mock
async def test_openai_error_http_es_502():
    respx.post(OPENAI_URL).mock(return_value=httpx.Response(401, json={}))
    with pytest.raises(ApiError) as exc:
        await embed_texts(["a"], make_settings(openai_api_key="sk"))
    assert exc.value.status == 502


@respx.mock
async def test_dimension_incorrecta_se_rechaza():
    respx.post(OPENAI_URL).mock(
        return_value=httpx.Response(200, json={"data": [{"index": 0, "embedding": [0.1] * 10}]})
    )
    with pytest.raises(ApiError):
        await embed_texts(["a"], make_settings(openai_api_key="sk"))


async def test_gemini_pide_dimension_y_normaliza(monkeypatch):
    from types import SimpleNamespace

    captured = {}

    class FakeModels:
        async def embed_content(self, *, model, contents, config):
            captured.update(model=model, dims=config.output_dimensionality, task=config.task_type)
            return SimpleNamespace(
                embeddings=[SimpleNamespace(values=[3.0] + [4.0] + [0.0] * 1534)]
            )

    class FakeClient:
        def __init__(self, api_key):
            self.aio = SimpleNamespace(models=FakeModels())

    monkeypatch.setattr("app.embeddings.genai.Client", FakeClient)
    res = await embed_texts(["hola"], make_settings(), task="query")
    assert captured == {"model": "gemini-embedding-001", "dims": 1536, "task": "RETRIEVAL_QUERY"}
    assert res.provider == "gemini" and res.vectors[0][:2] == [0.6, 0.8]


# ---------------------------------------------------------------------- chunking


def test_chunk_respeta_limite_y_cubre_todo_el_texto():
    paragraphs = [f"Párrafo {i}. " + ("contenido " * 30).strip() + "." for i in range(12)]
    chunks = chunk_text("\n\n".join(paragraphs), max_chars=600, overlap=100)
    assert len(chunks) > 1 and all(len(c) <= 600 for c in chunks)
    joined = "\n".join(chunks)
    assert all(f"Párrafo {i}." in joined for i in range(12))


def test_chunk_solape_entre_fragmentos():
    paragraphs = [f"P{i} " + "x" * 300 for i in range(4)]
    chunks = chunk_text("\n\n".join(paragraphs), max_chars=700, overlap=120)
    assert len(chunks) >= 2
    tail = chunks[0][-60:]
    assert tail.split()[-1] in chunks[1]


def test_chunk_texto_corto_y_vacios():
    assert chunk_text("hola mundo") == ["hola mundo"]
    assert chunk_text("\n\n  \n\n") == []


def test_chunk_oracion_gigante_se_corta_por_palabras():
    chunks = chunk_text("palabra " * 500, max_chars=300, overlap=0)
    assert all(len(c) <= 300 for c in chunks) and len(chunks) >= 13


def test_chunk_normaliza_saltos_windows():
    assert chunk_text("a\r\n\r\nb", max_chars=200) == ["a\n\nb"]


# ------------------------------------------------------------ utilidades de texto


def test_parse_property_json_con_cercas_y_saltos_reales():
    raw = '```json\n{"title": "Casa", "description": "linea1\nlinea2", "bedrooms": 3}\n```'
    data = parse_property_json(raw)
    assert data["bedrooms"] == 3 and "linea2" in data["description"]


@pytest.mark.parametrize("raw", ["no es json", "[1,2]", "{rota"])
def test_parse_property_json_invalido(raw):
    with pytest.raises(ExtractionError):
        parse_property_json(raw)


def test_clean_bot_prompt_quita_tools():
    raw = (
        "Role\nEres Urba.\nHerramientas disponibles\nbuscar_propiedades, enviar_media\n"
        "Paso: ejecutar crear_escalacion cuando pidan humano\n"
    )
    out = clean_bot_prompt(raw)
    assert "Herramientas disponibles" not in out
    assert "buscar_propiedades" not in out and "crear_escalacion" not in out
    assert "escalar al equipo humano" in out


def test_fit_to_limit():
    text = "palabra " * 100
    cut = fit_to_limit(text, 50)
    assert len(cut) <= 50 and not cut.endswith(" ")
    assert fit_to_limit("corto", 50) == "corto"
