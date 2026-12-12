"""Conversión de fotos a JPEG para Instagram.

Instagram solo acepta imágenes PNG/JPEG de hasta 8 MB y el catálogo guarda WebP. La API pide la
conversión la primera vez y guarda el resultado en su almacenamiento (caché): este módulo no
guarda nada ni ve datos del tenant, solo bytes de una foto que ya procesó el servicio `media`.

Reglas: primer cuadro si es animada, orientación EXIF aplicada, transparencia sobre blanco, lado
mayor ≤ `max_side` (sin agrandar), sin metadatos (no se copia EXIF/XMP/ICC), tope de píxeles de
entrada contra "bombas de descompresión" y, si pasa de 8 MB, se baja la calidad.
"""

from __future__ import annotations

import io
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

INSTAGRAM_MAX_BYTES = 8 * 1024 * 1024
MAX_INPUT_PIXELS = 40_000_000


class JpegError(ValueError):
    """La imagen no se pudo leer o convertir."""


def to_jpeg(data: bytes, *, max_side: int = 1440, quality: int = 82) -> tuple[bytes, int, int]:
    """Devuelve (jpeg, ancho, alto)."""
    Image.MAX_IMAGE_PIXELS = MAX_INPUT_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as src:
                src.seek(0)
                img = ImageOps.exif_transpose(src) or src
                img.load()
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
    ) as exc:
        raise JpegError("No se pudo leer la imagen") from exc

    if img.mode in ("RGBA", "LA", "P"):
        rgba = img.convert("RGBA")
        canvas = Image.new("RGB", rgba.size, (255, 255, 255))
        canvas.paste(rgba, mask=rgba.getchannel("A"))
        img = canvas
    elif img.mode != "RGB":
        img = img.convert("RGB")
    img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)

    q = quality
    while True:
        out = io.BytesIO()
        img.save(out, format="JPEG", quality=q, optimize=True, progressive=True)
        raw = out.getvalue()
        if len(raw) <= INSTAGRAM_MAX_BYTES or q <= 50:
            break
        q -= 10
    if len(raw) > INSTAGRAM_MAX_BYTES:
        raise JpegError("La imagen convertida supera 8 MB")
    return raw, img.width, img.height
