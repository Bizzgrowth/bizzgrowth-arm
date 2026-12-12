"""Formatos (relación de aspecto) de Gemini Image.

Tabla oficial de Nano Banana 2.1 a 1K (aistudio.google.com/docs/image-generation): los
10 formatos de siempre más 21:9; los extremos 1:4, 4:1, 1:8 y 8:1 solo los acepta Nano Banana 2.1.
Misma tabla que `COPILOT_IMAGE_RATIOS` de packages/contracts (copilot-images.ts).
"""

from __future__ import annotations

import io
import math

from PIL import Image

RATIOS: dict[str, tuple[int, int]] = {
    "1:1": (1024, 1024),
    "4:5": (928, 1152),
    "3:4": (896, 1200),
    "2:3": (848, 1264),
    "9:16": (768, 1376),
    "4:3": (1200, 896),
    "5:4": (1152, 928),
    "3:2": (1264, 848),
    "16:9": (1376, 768),
    "21:9": (1584, 672),
    "1:4": (512, 2048),
    "4:1": (2048, 512),
    "1:8": (384, 3072),
    "8:1": (3072, 384),
}
# Solo Nano Banana 2.1: con otro modelo de la cadena se usa el formato estándar más cercano.
EXTENDED = {"1:4", "4:1", "1:8", "8:1"}
EXTENDED_MODELS = ("gemini-nano-banana-2.1",)


def ratio_value(key: str) -> float:
    w, h = RATIOS[key]
    return w / h


def closest_ratio(width: int, height: int, *, standard_only: bool = False) -> str:
    """Relación soportada más cercana a `width:height` (en escala logarítmica)."""
    target = math.log(max(width, 1) / max(height, 1))
    keys = [k for k in RATIOS if not (standard_only and k in EXTENDED)]
    return min(keys, key=lambda k: abs(math.log(ratio_value(k)) - target))


def ratio_for_model(key: str, model: str) -> str:
    """El formato pedido, o el estándar más cercano si este modelo no lo acepta."""
    if key in EXTENDED and model not in EXTENDED_MODELS:
        w, h = RATIOS[key]
        return closest_ratio(w, h, standard_only=True)
    return key


def image_size(data: bytes) -> tuple[int, int]:
    """Ancho y alto de una imagen (Pillow); (0, 0) si no se puede leer."""
    try:
        with Image.open(io.BytesIO(data)) as img:
            return img.size
    except Exception:  # noqa: BLE001 — una imagen ilegible no frena: se usa el formato pedido
        return (0, 0)


def center_crop(data: bytes, key: str) -> tuple[bytes, int, int]:
    """Recorte centrado a la relación `key` (sin IA), a lo sumo del tamaño 1K de la tabla. PNG."""
    target_w, target_h = RATIOS[key]
    with Image.open(io.BytesIO(data)) as src:
        img = src.convert("RGB")
    w, h = img.size
    want = target_w / target_h
    if w / h > want:
        new_w = round(h * want)
        left = (w - new_w) // 2
        img = img.crop((left, 0, left + new_w, h))
    else:
        new_h = round(w / want)
        top = (h - new_h) // 2
        img = img.crop((0, top, w, top + new_h))
    if img.width > target_w:
        img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    img.save(out, format="PNG", optimize=True)
    return out.getvalue(), img.width, img.height
