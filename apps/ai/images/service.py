"""Edición y creación de imágenes con Gemini Image. Sin estado y sin base.

`generate` recorre la cadena de modelos de imagen (por defecto `gemini-nano-banana-2.1` y su
respaldo `gemini-3.1-flash-lite-image`): el primero que devuelva una imagen gana. Un bloqueo de
los filtros de seguridad de Google NO pasa al siguiente modelo (es el contenido, no el modelo):
se informa como `ImageBlocked`. Todas las imágenes de Gemini llevan SynthID.

Formatos: editar conserva el formato de la foto (la relación soportada más cercana); otro formato
se pide con `aspect_ratio` y `fit`: `crop` recorta centrado ANTES (sin IA; si solo se pidió el
formato, no se llama al modelo y cuesta 0) y `extend` completa los bordes con IA (outpainting).
"""

from __future__ import annotations

import base64
import logging
import time
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from google import genai
from google.genai import types

from images import formats
from images.prompts import (
    CREATE_SYSTEM,
    CROP_NOTE,
    EDIT_SYSTEM,
    EXTEND_NOTE,
    create_prompt,
    edit_prompt,
)

logger = logging.getLogger(__name__)

CALL_TIMEOUT_MS = 120_000
BLOCK_REASONS = {
    "SAFETY",
    "IMAGE_SAFETY",
    "PROHIBITED_CONTENT",
    "IMAGE_PROHIBITED_CONTENT",
    "BLOCKLIST",
    "SPII",
}
OUT_MIMES = {"image/png", "image/jpeg", "image/webp"}


class ImageBlocked(Exception):
    """Los filtros de seguridad de Google no devolvieron imagen (contenido no permitido)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class ImageUnavailable(Exception):
    """Ningún modelo de la cadena devolvió imagen (errores, plazo o sin imagen)."""

    def __init__(self, attempts: list[dict[str, Any]]) -> None:
        super().__init__("ningún modelo de imagen respondió")
        self.attempts = attempts


@dataclass
class Picture:
    data: bytes
    mime: str


@dataclass
class Generated:
    data: bytes
    mime: str
    width: int
    height: int
    aspect_ratio: str
    model: str
    tokens_in: int = 0
    tokens_out: int = 0
    tokens_thought: int = 0
    note: str | None = None
    attempts: list[dict[str, Any]] = field(default_factory=list)

    def out(self) -> dict[str, Any]:
        return {
            "image_base64": base64.b64encode(self.data).decode("ascii"),
            "mime_type": self.mime,
            "width": self.width,
            "height": self.height,
            "aspect_ratio": self.aspect_ratio,
            "model": self.model,
            "note": self.note,
            "usage": {
                "provider": "gemini" if self.tokens_in or self.tokens_out else "propio",
                "model": self.model,
                "tokens_in": self.tokens_in,
                "tokens_out": self.tokens_out,
                "tokens_thought": self.tokens_thought,
                "rounds": 1 if self.tokens_in or self.tokens_out else 0,
                "attempts": self.attempts,
            },
        }


@dataclass
class Request:
    mode: str  # edit | create
    instruction: str
    images: list[Picture]
    aspect_ratio: str | None
    fit: str | None  # crop | extend | None
    format_only: bool
    image_size: str
    context: str | None
    models: list[str]
    api_key: str


@lru_cache(maxsize=8)
def _client(api_key: str) -> genai.Client:
    return genai.Client(api_key=api_key)


def _target_ratio(req: Request) -> tuple[str, str | None]:
    """(formato de salida, nota para la persona)."""
    base = req.images[0] if req.images else None
    if req.aspect_ratio and req.aspect_ratio in formats.RATIOS:
        return req.aspect_ratio, None
    if req.mode == "edit" and base is not None:
        w, h = formats.image_size(base.data)
        if w and h:
            return formats.closest_ratio(w, h), None
    return "1:1", None


def _usage(resp: Any) -> tuple[int, int, int]:
    meta = getattr(resp, "usage_metadata", None)
    if meta is None:
        return 0, 0, 0
    thought = int(getattr(meta, "thoughts_token_count", 0) or 0)
    out = int(getattr(meta, "candidates_token_count", 0) or 0) + thought
    return int(getattr(meta, "prompt_token_count", 0) or 0), out, thought


def _picture_of(resp: Any) -> tuple[Picture | None, str]:
    cands = getattr(resp, "candidates", None) or []
    reason = ""
    for cand in cands:
        reason = str(getattr(cand, "finish_reason", "") or "").split(".")[-1]
        content = getattr(cand, "content", None)
        for part in getattr(content, "parts", None) or []:
            blob = getattr(part, "inline_data", None)
            if blob is not None and getattr(blob, "data", None):
                return Picture(blob.data, blob.mime_type or "image/png"), reason
    feedback = getattr(resp, "prompt_feedback", None)
    block = str(getattr(feedback, "block_reason", "") or "").split(".")[-1]
    return None, block or reason


async def _call(req: Request, model: str, ratio: str, parts: list[types.Part]) -> Any:
    config = types.GenerateContentConfig(
        system_instruction=EDIT_SYSTEM if req.mode == "edit" else CREATE_SYSTEM,
        response_modalities=["IMAGE"],
        image_config=types.ImageConfig(
            aspect_ratio=formats.ratio_for_model(ratio, model), image_size=req.image_size
        ),
        http_options=types.HttpOptions(timeout=CALL_TIMEOUT_MS),
    )
    contents = [types.Content(role="user", parts=parts)]
    return await _client(req.api_key).aio.models.generate_content(
        model=model, contents=contents, config=config
    )


def _parts(req: Request, ratio: str, base: Picture | None) -> list[types.Part]:
    pics = ([base] if base else []) + req.images[1:]
    if req.mode == "create":
        pics = req.images
    parts = [types.Part.from_bytes(data=p.data, mime_type=p.mime) for p in pics]
    if req.mode == "edit":
        note = None
        if req.aspect_ratio and req.fit == "extend":
            note = EXTEND_NOTE.format(ratio=ratio)
        elif req.aspect_ratio and req.fit == "crop":
            note = CROP_NOTE.format(ratio=ratio)
        text = edit_prompt(req.instruction, ratio_note=note, refs=max(len(pics) - 1, 0))
    else:
        text = create_prompt(req.instruction, context=req.context, refs=len(pics))
    parts.append(types.Part(text=text))
    return parts


async def generate(req: Request) -> Generated:
    ratio, note = _target_ratio(req)
    base = req.images[0] if req.mode == "edit" and req.images else None
    if base is not None and req.aspect_ratio and req.fit == "crop":
        data, w, h = formats.center_crop(base.data, ratio)
        base = Picture(data, "image/png")
        if req.format_only:
            # Solo cambiar el formato recortando: sin IA y sin costo.
            return Generated(data, "image/png", w, h, ratio, "recorte", note="Recorte centrado.")
    attempts: list[dict[str, Any]] = []
    tokens_in = tokens_out = thought = 0
    for model in req.models:
        started = time.monotonic()
        try:
            resp = await _call(req, model, ratio, _parts(req, ratio, base))
        except Exception as exc:  # noqa: BLE001 — se prueba el siguiente modelo de la cadena
            attempts.append(
                {
                    "provider": "gemini",
                    "model": model,
                    "error": type(exc).__name__,
                    "duration_ms": int((time.monotonic() - started) * 1000),
                }
            )
            logger.warning("imagen: %s falló (%s)", model, type(exc).__name__)
            continue
        t_in, t_out, t_th = _usage(resp)
        tokens_in, tokens_out, thought = tokens_in + t_in, tokens_out + t_out, thought + t_th
        pic, reason = _picture_of(resp)
        attempts.append(
            {
                "provider": "gemini",
                "model": model,
                "error": None if pic else (reason or "no_image"),
                "duration_ms": int((time.monotonic() - started) * 1000),
            }
        )
        if pic is None and reason in BLOCK_REASONS:
            raise ImageBlocked(reason)
        if pic is None:
            continue
        w, h = formats.image_size(pic.data)
        mime = pic.mime if pic.mime in OUT_MIMES else "image/png"
        return Generated(
            pic.data,
            mime,
            w,
            h,
            formats.ratio_for_model(ratio, model),
            model,
            tokens_in,
            tokens_out,
            thought,
            note,
            attempts,
        )
    raise ImageUnavailable(attempts)
