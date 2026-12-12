"""`/images/*`: editar, crear y analizar imágenes para el copiloto del EQUIPO.

Solo los llama la API (token interno), después de verificar el permiso de la persona, el
interruptor de la inmobiliaria, el tope diario y la política de contenido. Nunca el Empleado IA
de clientes. Sin estado: las imágenes llegan en base64 y vuelven en base64.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
from typing import Annotated, Any

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.errors import ApiError, ok
from app.image_schemas import ImageAnalyzeIn, ImageGenerateIn, ImagePartIn, ImageSheetIn
from images.fake import fake_generate
from images.prompts import analyze_prompt, suggest_prompt
from images.service import ImageBlocked, ImageUnavailable, Picture, Request, generate
from images.sheet import contact_sheet, photos_pdf
from multimodal.understanding import MediaUnavailable, media_links, understand

router = APIRouter()

DEFAULT_IMAGE_MODELS = ["gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"]
MAX_IMAGE_BYTES = 10 * 1024 * 1024


def _picture(p: ImagePartIn) -> Picture:
    data = p.data_base64.split(",", 1)[1] if p.data_base64.startswith("data:") else p.data_base64
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ApiError(422, "INVALID_BASE64", "La imagen no es base64 válido") from exc
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise ApiError(422, "INVALID_MEDIA_SIZE", "La imagen está vacía o supera 10 MB")
    return Picture(raw, p.mime_type)


def _blocked(reason: str) -> ApiError:
    return ApiError(
        422,
        "IMAGE_BLOCKED",
        "Los filtros de seguridad de Google no permitieron esa imagen",
        {"reason": reason},
    )


@router.post("/images/generate")
async def images_generate(
    payload: ImageGenerateIn, settings: Annotated[Settings, Depends(get_settings)]
) -> dict[str, Any]:
    pictures = [_picture(p) for p in payload.images]
    if payload.mode == "edit" and not pictures:
        raise ApiError(422, "VALIDATION_ERROR", "Para editar hace falta la foto")
    chosen = payload.image_models
    models = chosen.models if chosen else DEFAULT_IMAGE_MODELS
    key = (chosen.api_key if chosen else None) or settings.google_api_key or ""
    req = Request(
        mode=payload.mode,
        instruction=payload.instruction.strip(),
        images=pictures,
        aspect_ratio=payload.ratio(),
        fit=payload.fit,
        format_only=payload.format_only,
        image_size=payload.image_size,
        context=payload.context,
        models=models,
        api_key=key,
    )
    try:
        if settings.ai_fake_mode:
            return ok(fake_generate(req).out())
        if not key and not (payload.format_only and payload.fit == "crop"):
            raise ApiError(
                503,
                "AI_NOT_CONFIGURED",
                "Las imágenes con IA necesitan la clave de Gemini (consola de IA o GOOGLE_API_KEY)",
            )
        return ok((await generate(req)).out())
    except ImageBlocked as exc:
        raise _blocked(exc.reason) from exc
    except ImageUnavailable as exc:
        kinds = ", ".join(f"{a['model']}: {a['error']}" for a in exc.attempts) or "sin modelos"
        raise ApiError(
            502, "AI_UPSTREAM_ERROR", f"Ningún modelo de imagen respondió ({kinds})"
        ) from exc


@router.post("/images/analyze")
async def images_analyze(
    payload: ImageAnalyzeIn, settings: Annotated[Settings, Depends(get_settings)]
) -> dict[str, Any]:
    """Describir o revisar una foto con la cadena de texto/visión CONFIGURADA (no Gemini fijo)."""
    pic = _picture(payload.image)
    if settings.ai_fake_mode:
        if payload.task == "prompt":
            return ok(
                {"text": "Sube la exposición y equilibra el color; deja todo lo demás igual."}
            )
        return ok({"text": "(modo simulado) Foto luminosa y ordenada; sirve para la galería."})
    links = media_links("image", payload.llm.chain if payload.llm else None, settings)
    if not links:
        raise ApiError(503, "MEDIA_NOT_SUPPORTED", "Ningún proveedor configurado analiza imágenes")
    try:
        result = await understand(
            "image",
            links,
            (suggest_prompt if payload.task == "prompt" else analyze_prompt)(payload.question),
            pic.data,
            pic.mime,
        )
    except MediaUnavailable as exc:
        kinds = ", ".join(f"{a['provider']}: {a['error']}" for a in exc.attempts)
        raise ApiError(502, "AI_UPSTREAM_ERROR", f"Los proveedores no pudieron ({kinds})") from exc
    return ok({"text": result.text[:1500], "usage": result.usage()})


@router.post("/images/contact-sheet")
async def images_contact_sheet(payload: ImageSheetIn) -> dict[str, Any]:
    """Mosaico numerado (JPEG) o PDF con las fotos: Pillow, sin IA ni costo."""
    photos = [(p.position, _picture(p).data) for p in payload.photos]
    if payload.format == "pdf":
        data = await asyncio.to_thread(photos_pdf, photos, payload.title)
        return ok(
            {"data_base64": base64.b64encode(data).decode("ascii"), "mime_type": "application/pdf"}
        )
    jpeg, w, h = await asyncio.to_thread(contact_sheet, photos, payload.title)
    return ok(
        {
            "data_base64": base64.b64encode(jpeg).decode("ascii"),
            "mime_type": "image/jpeg",
            "width": w,
            "height": h,
        }
    )
