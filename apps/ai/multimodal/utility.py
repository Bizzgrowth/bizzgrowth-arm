"""Utilidades de IA: transcripción, descripción de imagen, extracción de propiedad, bot prompt.

Reutiliza la lógica del bot legado (`agent/multimodal.py` y los endpoints `/extract-property` y
`/generate-bot-prompt` de `main.py`). Los errores de la API de Gemini se propagan (el legado los
tragaba y devolvía vacío); la capa HTTP los convierte en 502.
"""

from __future__ import annotations

import json
import re
from typing import Any

from google import genai
from google.genai import types

from multimodal.moderation import MODERATION_PROMPT, listing_text, parse_moderation
from multimodal.prompt_texts import EXTRACT_PROMPT, META_PROMPT

TOOL_NAMES = [
    "buscar_propiedades",
    "enviar_media",
    "actualizar_lead",
    "crear_escalacion",
    "solicitar_cita",
]
TOOL_SECTIONS = ["herramientas disponibles", "funciones internas", "tools available"]
TOOL_REPLACEMENTS = {
    "buscar_propiedades": "buscar opciones para el cliente",
    "enviar_media": "enviar fotos al cliente",
    "actualizar_lead": "registrar la informacion del cliente",
    "crear_escalacion": "escalar al equipo humano",
    "solicitar_cita": "agendar la cita",
}


class ExtractionError(Exception):
    """La IA no devolvió un JSON válido."""


def strip_fences(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1]
    if text.endswith("```"):
        text = text.rsplit("```", 1)[0]
    return text.strip()


def parse_property_json(raw: str) -> dict[str, Any]:
    raw = strip_fences(raw)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        # Gemini a veces mete saltos de línea reales dentro de los strings JSON.
        fixed = re.sub(
            r'"([^"]*)"',
            lambda m: '"' + m.group(1).replace("\n", "\\n").replace("\r", "") + '"',
            raw,
        )
        try:
            data = json.loads(fixed)
        except json.JSONDecodeError as exc:
            raise ExtractionError("La IA no retornó JSON válido") from exc
    if not isinstance(data, dict):
        raise ExtractionError("La IA no retornó un objeto JSON")
    return data


def clean_bot_prompt(text: str) -> str:
    """Quita referencias a nombres técnicos de tools que se cuelan en el prompt generado."""
    out: list[str] = []
    for line in strip_fences(text).split("\n"):
        low = line.lower().strip()
        if any(s in low for s in TOOL_SECTIONS):
            continue
        words = [w for w in low.replace("·", " ").replace(",", " ").split() if w]
        if words and all(w in TOOL_NAMES for w in words):
            continue
        for tool in TOOL_NAMES:
            line = line.replace(tool, TOOL_REPLACEMENTS[tool])
        out.append(line)
    return "\n".join(out).strip()


def fit_to_limit(text: str, limit: int) -> str:
    """Recorta en un salto de línea (o espacio) antes de `limit`, sin cortar palabras."""
    if len(text) <= limit:
        return text
    cut = text[:limit]
    pos = max(cut.rfind("\n"), cut.rfind(" "))
    return (cut[:pos] if pos > limit * 0.6 else cut).rstrip()


class UtilityService:
    def __init__(self, api_key: str, model: str) -> None:
        self._client = genai.Client(api_key=api_key)
        self._model = model

    @property
    def model(self) -> str:
        return self._model

    async def _generate(self, contents: Any, **config: Any) -> str:
        resp = await self._client.aio.models.generate_content(
            model=self._model,
            contents=contents,
            config=types.GenerateContentConfig(**config) if config else None,
        )
        return (resp.text or "").strip()

    async def transcribe_audio(self, audio: bytes, mime_type: str = "audio/ogg") -> str:
        mime = mime_type.split(";")[0].strip() or "audio/ogg"
        return await self._generate(
            [
                "Transcribe exactamente lo que dice este audio en español. "
                "Solo devuelve el texto transcrito, sin explicaciones ni comillas.",
                types.Part.from_bytes(data=audio, mime_type=mime),
            ]
        )

    async def describe_image(
        self, image: bytes, mime_type: str = "image/jpeg", caption: str = ""
    ) -> str:
        mime = mime_type.split(";")[0].strip() or "image/jpeg"
        prompt = (
            f'El usuario envio esta imagen con el mensaje: "{caption}". '
            if caption
            else "El usuario envio esta imagen. "
        )
        prompt += (
            "Describe brevemente que muestra en el contexto de bienes raices. "
            "Es una propiedad? Que tipo y caracteristicas tiene? Maximo 2 oraciones."
        )
        return await self._generate([types.Part.from_bytes(data=image, mime_type=mime), prompt])

    async def extract_property(self, text: str) -> dict[str, Any]:
        raw = await self._generate(EXTRACT_PROMPT + text, temperature=0.1, max_output_tokens=2000)
        return parse_property_json(raw)

    async def moderate_listing(self, listing: dict[str, Any]) -> dict[str, Any]:
        """Segunda opinión de moderación. ValueError si el modelo no devuelve JSON útil."""
        raw = await self._generate(
            f"{MODERATION_PROMPT}\n{listing_text(listing)}",
            temperature=0,
            max_output_tokens=600,
            response_mime_type="application/json",
        )
        return parse_moderation(raw)

    async def generate_bot_prompt(self, text: str, tenant_name: str, max_chars: int) -> str:
        content = META_PROMPT
        if tenant_name:
            content += f"\nNombre del negocio: {tenant_name}\n\n"
        content += f"Descripcion del negocio:\n{text}"
        content += (
            f"\n\nLONGITUD: el prompt completo NO debe superar {max_chars} caracteres; "
            "sé conciso sin perder ninguna sección."
        )
        raw = await self._generate(content, temperature=0.3, max_output_tokens=4000)
        return fit_to_limit(clean_bot_prompt(raw), max_chars)
