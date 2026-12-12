"""Mosaico numerado (hoja de contacto) y PDF con las fotos de una publicación.

Sin IA ni costo: Pillow en nuestro servidor. Cada miniatura lleva el NÚMERO de su posición en la
galería (1 = portada), igual que «muéstrame la 3» y «reemplaza la foto 3».
"""

from __future__ import annotations

import io
import math

from PIL import Image, ImageDraw, ImageFont, ImageOps

CELL = 320  # lado de cada miniatura (px)
GAP = 8
MAX_COLS = 6
HEADER = 56


def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in ("DejaVuSans-Bold.ttf", "arialbd.ttf", "Arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _open(data: bytes) -> Image.Image | None:
    try:
        with Image.open(io.BytesIO(data)) as img:
            return ImageOps.exif_transpose(img).convert("RGB")
    except Exception:  # noqa: BLE001 — una foto ilegible queda como recuadro gris numerado
        return None


def _badge(draw: ImageDraw.ImageDraw, x: int, y: int, n: int, font: ImageFont.ImageFont) -> None:
    text = str(n)
    box = draw.textbbox((0, 0), text, font=font)
    w, h = box[2] - box[0], box[3] - box[1]
    pad = 10
    draw.rounded_rectangle(
        (x + 8, y + 8, x + 8 + w + pad * 2, y + 8 + h + pad * 2), radius=10, fill=(17, 24, 39)
    )
    draw.text((x + 8 + pad - box[0], y + 8 + pad - box[1]), text, font=font, fill=(255, 255, 255))


def contact_sheet(photos: list[tuple[int, bytes]], title: str) -> tuple[bytes, int, int]:
    """JPEG con las miniaturas en cuadrícula y su número. `photos` = [(posición, bytes)]."""
    count = max(len(photos), 1)
    cols = min(MAX_COLS, max(2, math.ceil(math.sqrt(count))))
    rows = math.ceil(count / cols)
    width = cols * CELL + (cols + 1) * GAP
    height = HEADER + rows * CELL + (rows + 1) * GAP
    sheet = Image.new("RGB", (width, height), (245, 245, 244))
    draw = ImageDraw.Draw(sheet)
    draw.text((GAP * 2, 16), title[:80], font=_font(26), fill=(17, 24, 39))
    badge = _font(28)
    for i, (number, data) in enumerate(photos):
        x = GAP + (i % cols) * (CELL + GAP)
        y = HEADER + GAP + (i // cols) * (CELL + GAP)
        img = _open(data)
        if img is None:
            draw.rectangle((x, y, x + CELL, y + CELL), fill=(214, 211, 209))
        else:
            sheet.paste(ImageOps.fit(img, (CELL, CELL), Image.Resampling.LANCZOS), (x, y))
        _badge(draw, x, y, number, badge)
    out = io.BytesIO()
    sheet.save(out, format="JPEG", quality=85, optimize=True)
    return out.getvalue(), width, height


def photos_pdf(photos: list[tuple[int, bytes]], title: str) -> bytes:
    """PDF de una página por foto (máx. 1600 px de lado), con su número arriba."""
    pages: list[Image.Image] = []
    font = _font(30)
    for number, data in photos:
        img = _open(data) or Image.new("RGB", (800, 600), (214, 211, 209))
        img.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        page = Image.new("RGB", (img.width, img.height + 60), (255, 255, 255))
        page.paste(img, (0, 60))
        ImageDraw.Draw(page).text(
            (16, 14), f"Foto {number} · {title[:60]}", font=font, fill=(17, 24, 39)
        )
        pages.append(page)
    if not pages:
        pages = [Image.new("RGB", (800, 600), (255, 255, 255))]
    out = io.BytesIO()
    first, *rest = pages
    first.save(out, format="PDF", save_all=True, append_images=rest, resolution=110)
    return out.getvalue()
