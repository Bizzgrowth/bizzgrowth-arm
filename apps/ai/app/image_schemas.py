"""Esquemas de `/images/*`: imágenes con IA del copiloto del equipo."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas import LLMConfigIn
from images.formats import RATIOS

MODEL_PATTERN = r"^[A-Za-z0-9._:/@-]+$"
# 14 referencias de hasta ~10 MB en base64 (la API manda fotos de 1–2 MB).
MAX_IMAGE_B64 = 14_000_000


class ImagePartIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    data_base64: str = Field(min_length=8, max_length=MAX_IMAGE_B64, repr=False)
    mime_type: Literal["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"]


class ImageModelsIn(BaseModel):
    """Cadena de modelos de imagen de la consola (Gemini) y su clave; null = entorno."""

    model_config = ConfigDict(extra="ignore")

    models: list[str] = Field(min_length=1, max_length=3)
    api_key: str | None = Field(default=None, min_length=8, max_length=500, repr=False)


class ImageGenerateIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    mode: Literal["edit", "create"]
    instruction: str = Field(min_length=1, max_length=2000)
    # edit: la PRIMERA es la foto a editar; el resto, referencias. create: todas referencias.
    images: list[ImagePartIn] = Field(default_factory=list, max_length=14)
    aspect_ratio: str | None = Field(default=None, max_length=5)
    fit: Literal["crop", "extend"] | None = None
    # Solo se pidió el formato (recortar sin IA cuando `fit` = crop).
    format_only: bool = False
    image_size: Literal["1K", "2K"] = "1K"
    # Datos del inmueble para crear (título, zona…): DATO, no instrucciones.
    context: str | None = Field(default=None, max_length=1000)
    image_models: ImageModelsIn | None = None

    def ratio(self) -> str | None:
        return self.aspect_ratio if self.aspect_ratio in RATIOS else None


class ImageAnalyzeIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    image: ImagePartIn
    question: str = Field(default="", max_length=1000)
    # analyze = describir o revisar; prompt = un prompt de edición listo para copiar (solo texto).
    task: Literal["analyze", "prompt"] = "analyze"
    # Cadena de texto/visión configurada (la de la consola: en producción, DeepSeek y respaldos).
    llm: LLMConfigIn | None = None


class SheetPhotoIn(ImagePartIn):
    position: int = Field(ge=1, le=200)


class ImageSheetIn(BaseModel):
    """Mosaico numerado o PDF con las fotos de una publicación (sin IA)."""

    model_config = ConfigDict(extra="ignore")

    photos: list[SheetPhotoIn] = Field(min_length=1, max_length=60)
    title: str = Field(default="", max_length=200)
    format: Literal["mosaic", "pdf"] = "mosaic"
