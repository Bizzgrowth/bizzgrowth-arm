"""Embeddings de 1536 dimensiones (columna `vector(1536)`): Gemini u OpenAI, configurable."""

from __future__ import annotations

import hashlib
import math
import struct
from dataclasses import dataclass

import httpx
from google import genai
from google.genai import types

from app.config import Settings
from app.constants import EMBEDDING_DIMENSIONS, EMBEDDING_MODEL_GEMINI
from app.errors import ApiError

OPENAI_URL = "https://api.openai.com/v1/embeddings"


@dataclass
class EmbeddingResult:
    vectors: list[list[float]]
    provider: str
    model: str
    dimensions: int


def l2_normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in vec))
    return [x / norm for x in vec] if norm else vec


def fake_embedding(text: str, dims: int) -> list[float]:
    """Vector determinista (hash SHA-256 expandido) y normalizado; solo para modo simulado."""
    values: list[float] = []
    counter = 0
    while len(values) < dims:
        digest = hashlib.sha256(f"{counter}:{text}".encode()).digest()
        values.extend(v / 2**31 for v in struct.unpack(">8i", digest))
        counter += 1
    return l2_normalize(values[:dims])


async def _gemini(texts: list[str], settings: Settings, task: str) -> list[list[float]]:
    client = genai.Client(api_key=settings.google_api_key)
    resp = await client.aio.models.embed_content(
        model=EMBEDDING_MODEL_GEMINI,
        contents=texts,  # type: ignore[arg-type]
        config=types.EmbedContentConfig(
            output_dimensionality=EMBEDDING_DIMENSIONS,
            task_type="RETRIEVAL_QUERY" if task == "query" else "RETRIEVAL_DOCUMENT",
        ),
    )
    # Con dimensionalidad reducida Gemini no normaliza: se normaliza aquí (similitud coseno).
    return [l2_normalize(list(e.values or [])) for e in (resp.embeddings or [])]


async def _openai(texts: list[str], settings: Settings) -> list[list[float]]:
    async with httpx.AsyncClient(timeout=30) as client:
        resp = await client.post(
            OPENAI_URL,
            headers={"Authorization": f"Bearer {settings.openai_api_key}"},
            json={
                "model": settings.embedding_model_openai,
                "input": texts,
                "dimensions": EMBEDDING_DIMENSIONS,
            },
        )
    if resp.status_code >= 400:
        raise ApiError(502, "AI_UPSTREAM_ERROR", f"OpenAI respondió {resp.status_code}")
    rows = sorted(resp.json()["data"], key=lambda r: r["index"])
    return [r["embedding"] for r in rows]


async def embed_texts(
    texts: list[str], settings: Settings, task: str = "document"
) -> EmbeddingResult:
    provider = settings.embedding_provider_resolved
    dims = EMBEDDING_DIMENSIONS
    if provider is None:
        raise ApiError(
            503,
            "AI_NOT_CONFIGURED",
            "Embeddings no configurados: defina GOOGLE_API_KEY u OPENAI_API_KEY.",
        )
    if provider == "fake":
        return EmbeddingResult([fake_embedding(t, dims) for t in texts], "fake", "fake", dims)
    try:
        if provider == "openai":
            vectors = await _openai(texts, settings)
            model = settings.embedding_model_openai
        else:
            vectors = await _gemini(texts, settings, task)
            model = EMBEDDING_MODEL_GEMINI
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(
            502, "AI_UPSTREAM_ERROR", f"Error del proveedor de embeddings: {exc}"
        ) from exc
    if len(vectors) != len(texts) or any(len(v) != dims for v in vectors):
        raise ApiError(
            502, "AI_UPSTREAM_ERROR", f"El proveedor no devolvió vectores de {dims} dimensiones"
        )
    return EmbeddingResult(vectors, provider, model, dims)
