"""Utilidades de IA: multimedia, extracción, bot prompt, embeddings y chunking."""

from __future__ import annotations

import asyncio
import base64
import binascii
from typing import Annotated, Any

from fastapi import APIRouter, Depends

from app.chunking import chunk_text
from app.config import Settings, get_settings
from app.constants import BOT_PROMPT_MAX_CHARS
from app.deps import get_utility
from app.embeddings import embed_texts
from app.errors import ApiError, ai_not_configured, ok
from app.schemas import (
    ChunkIn,
    DescribeIn,
    DocumentIn,
    EmbeddingsIn,
    ExtractPropertyIn,
    GenerateBotPromptIn,
    LLMConfigIn,
    ModerateListingIn,
    ToJpegIn,
    TranscribeIn,
)
from multimodal import understanding as media
from multimodal.fake import FakeUtility
from multimodal.jpeg import JpegError, to_jpeg
from multimodal.understanding import MediaLink, MediaUnavailable, media_links
from multimodal.utility import ExtractionError, UtilityService

router = APIRouter()

MAX_MEDIA_BYTES = 25 * 1024 * 1024

Utility = UtilityService | FakeUtility
UtilityDep = Annotated[Utility | None, Depends(get_utility)]


def _require(util: Utility | None) -> Utility:
    if util is None:
        raise ai_not_configured()
    return util


def _decode(data: str) -> bytes:
    if data.startswith("data:") and "," in data:  # tolera prefijo data URI
        data = data.split(",", 1)[1]
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ApiError(422, "INVALID_BASE64", "El contenido no es base64 válido") from exc
    if not raw or len(raw) > MAX_MEDIA_BYTES:
        raise ApiError(422, "INVALID_MEDIA_SIZE", "El archivo está vacío o supera 25 MB")
    return raw


def _upstream(exc: Exception) -> ApiError:
    return ApiError(502, "AI_UPSTREAM_ERROR", f"Error del proveedor de IA: {type(exc).__name__}")


def _media_error(exc: MediaUnavailable) -> ApiError:
    """Sin proveedor que pueda (503) o todos fallaron (502): la API responde con honestidad."""
    if not exc.attempts:
        return ApiError(
            503,
            "MEDIA_NOT_SUPPORTED",
            "Ningún proveedor configurado puede procesar este tipo de archivo",
        )
    kinds = ", ".join(f"{a['provider']}: {a['error']}" for a in exc.attempts)
    return ApiError(502, "AI_UPSTREAM_ERROR", f"Los proveedores de IA no pudieron ({kinds})")


def _links(
    kind: media.Kind,
    llm: LLMConfigIn | None,
    settings: Settings,
    transcriber: media.Transcriber = "own",
) -> list[MediaLink]:
    """Proveedores para `kind`. Sin cadena ni claves del servidor → 503 AI_NOT_CONFIGURED."""
    links = media_links(kind, llm.chain if llm else None, settings, transcriber)
    if not links and llm is None:
        raise ai_not_configured()
    return links


def _legacy(util: Utility | None, settings: Settings) -> Utility | None:
    """Modo simulado o doble de prueba: responde el servicio inyectado, sin cadena."""
    if settings.ai_fake_mode or (util is not None and not isinstance(util, UtilityService)):
        return util
    return None


@router.post("/media/transcribe")
async def transcribe(
    payload: TranscribeIn, util: UtilityDep, settings: Annotated[Settings, Depends(get_settings)]
) -> dict[str, Any]:
    """Nota de voz → texto. `usage` dice qué proveedor lo hizo y cuánto costó (con la
    transcripción propia, `propio` y 0 tokens). Los tramos dudosos llegan marcados en el texto."""
    audio = _decode(payload.audio_base64)
    legacy = _legacy(util, settings)
    try:
        if legacy is not None:
            return ok({"text": await legacy.transcribe_audio(audio, payload.mime_type)})
        links = _links("audio", payload.llm, settings, payload.transcriber)
        result = await media.transcribe(links, audio, payload.mime_type, payload.vocabulary)
    except ApiError:
        raise
    except MediaUnavailable as exc:
        raise _media_error(exc) from exc
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok({"text": result.text, "usage": result.usage()})


@router.post("/media/describe")
async def describe(
    payload: DescribeIn, util: UtilityDep, settings: Annotated[Settings, Depends(get_settings)]
) -> dict[str, Any]:
    """Imagen → descripción útil para el negocio, sin inventar."""
    image = _decode(payload.image_base64)
    legacy = _legacy(util, settings)
    try:
        if legacy is not None:
            text = await legacy.describe_image(image, payload.mime_type, payload.caption)
            return ok({"description": text})
        links = _links("image", payload.llm, settings)
        result = await media.describe(
            links, image, payload.mime_type, payload.caption, payload.max_chars
        )
    except ApiError:
        raise
    except MediaUnavailable as exc:
        raise _media_error(exc) from exc
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok({"description": result.text, "usage": result.usage()})


@router.post("/media/document")
async def document(
    payload: DocumentIn, util: UtilityDep, settings: Annotated[Settings, Depends(get_settings)]
) -> dict[str, Any]:
    """Documento del cliente (texto ya extraído o PDF escaneado) → resumen corto."""
    pdf = _decode(payload.pdf_base64) if payload.pdf_base64 and not payload.text else None
    text = (payload.text or "").strip() or None
    legacy = _legacy(util, settings)
    try:
        if legacy is not None:
            summary = await legacy.summarize_document(text or "", payload.filename)
            return ok({"summary": summary})
        links = _links("text" if text else "pdf", payload.llm, settings)
        result = await media.summarize_document(
            links, text=text, pdf=pdf, filename=payload.filename, max_chars=payload.max_chars
        )
    except ApiError:
        raise
    except MediaUnavailable as exc:
        raise _media_error(exc) from exc
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok({"summary": result.text, "usage": result.usage()})


@router.post("/media/to-jpeg")
async def media_to_jpeg(payload: ToJpegIn) -> dict[str, Any]:
    """Foto → JPEG apto para Instagram. No usa el modelo: funciona sin GEMINI_API_KEY."""
    image = _decode(payload.image_base64)
    try:
        jpeg, width, height = await asyncio.to_thread(
            to_jpeg, image, max_side=payload.max_side, quality=payload.quality
        )
    except JpegError as exc:
        raise ApiError(422, "INVALID_IMAGE", str(exc)) from exc
    return ok(
        {
            "jpeg_base64": base64.b64encode(jpeg).decode("ascii"),
            "width": width,
            "height": height,
            "size_bytes": len(jpeg),
        }
    )


@router.post("/extract-property")
async def extract_property(payload: ExtractPropertyIn, util: UtilityDep) -> dict[str, Any]:
    service = _require(util)
    try:
        data = await service.extract_property(payload.text.strip())
    except ExtractionError as exc:
        raise ApiError(
            422,
            "EXTRACTION_FAILED",
            "La IA no retornó JSON válido. Intenta con un texto más claro.",
        ) from exc
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok(data)


@router.post("/moderation/listing")
async def moderate_listing(payload: ModerateListingIn, util: UtilityDep) -> dict[str, Any]:
    """Moderación de un anuncio: ok | review | block con motivos. Sin IA → 503."""
    service = _require(util)
    try:
        result = await service.moderate_listing(payload.model_dump())
    except ValueError as exc:
        raise ApiError(502, "AI_UPSTREAM_ERROR", "La IA no devolvió una revisión válida") from exc
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok(result)


@router.post("/generate-bot-prompt")
async def generate_bot_prompt(payload: GenerateBotPromptIn, util: UtilityDep) -> dict[str, Any]:
    service = _require(util)
    try:
        prompt = await service.generate_bot_prompt(
            payload.text.strip(), payload.tenant_name.strip(), BOT_PROMPT_MAX_CHARS
        )
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok({"bot_prompt": prompt, "chars": len(prompt)})


@router.post("/embeddings")
async def embeddings(
    payload: EmbeddingsIn, settings: Annotated[Settings, Depends(get_settings)]
) -> dict[str, Any]:
    result = await embed_texts(payload.texts, settings, payload.task)
    return ok(
        {
            "vectors": result.vectors,
            "dimensions": result.dimensions,
            "provider": result.provider,
            "model": result.model,
        }
    )


@router.post("/chunk")
def chunk(payload: ChunkIn) -> dict[str, Any]:
    chunks = chunk_text(payload.text, payload.max_chars, payload.overlap)
    return ok(
        {
            "chunks": [{"index": i, "text": c, "chars": len(c)} for i, c in enumerate(chunks)],
            "count": len(chunks),
        }
    )
