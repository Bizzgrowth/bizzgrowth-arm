"""Imágenes simuladas (AI_FAKE_MODE): deterministas, sin llamar a Google."""

from __future__ import annotations

import hashlib
import io

from PIL import Image

from images import formats
from images.service import Generated, ImageBlocked, Request

# Palabra que simula un bloqueo de los filtros de seguridad de Google (pruebas E2E).
FAKE_BLOCK_WORD = "BLOQUEO_SIMULADO"


def fake_generate(req: Request) -> Generated:
    if FAKE_BLOCK_WORD in req.instruction:
        raise ImageBlocked("IMAGE_SAFETY")
    ratio = req.aspect_ratio if req.aspect_ratio in formats.RATIOS else None
    if ratio is None and req.mode == "edit" and req.images:
        w, h = formats.image_size(req.images[0].data)
        ratio = formats.closest_ratio(w, h) if w and h else "1:1"
    ratio = ratio or "1:1"
    w, h = formats.RATIOS[ratio]
    digest = hashlib.sha256(f"{req.mode}|{req.instruction}|{ratio}".encode()).digest()
    img = Image.new("RGB", (w, h), (digest[0], digest[1], digest[2]))
    out = io.BytesIO()
    img.save(out, format="PNG")
    return Generated(
        out.getvalue(),
        "image/png",
        w,
        h,
        ratio,
        "simulado",
        tokens_in=300,
        tokens_out=1120,
        note=None,
    )
