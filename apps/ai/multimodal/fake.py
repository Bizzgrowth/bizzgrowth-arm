"""Utilidades simuladas (AI_FAKE_MODE=true): salidas deterministas sin llamar a Gemini."""

from __future__ import annotations

import re
from typing import Any


class FakeUtility:
    model = "fake"

    async def transcribe_audio(self, audio: bytes, mime_type: str = "audio/ogg") -> str:
        return "Hola, estoy buscando un apartamento en arriendo (audio simulado)"

    async def describe_image(
        self, image: bytes, mime_type: str = "image/jpeg", caption: str = ""
    ) -> str:
        return "Fotografía de un apartamento moderno con sala luminosa (descripción simulada)."

    async def summarize_document(self, text: str, filename: str = "") -> str:
        return f"Documento {filename or 'sin nombre'} con información de un inmueble (simulado)."

    async def extract_property(self, text: str) -> dict[str, Any]:
        low = text.lower()
        is_rent = "arriendo" in low or "canon" in low
        beds = re.search(r"(\d+)\s*(?:hab|alcoba|cuarto)", low)
        baths = re.search(r"(\d+)\s*ba[nñ]o", low)
        price = re.search(r"\$?\s*(\d{1,3}(?:\.\d{3})+)", text)
        amount = int(price.group(1).replace(".", "")) if price else None
        return {
            "title": "Propiedad (extracción simulada)",
            "description": text[:200],
            "property_type": "house" if "casa" in low else "apartment",
            "operation_type": "rent" if is_rent else "sale",
            "price": 0 if is_rent else amount,
            "rent_price": amount if is_rent else None,
            "bedrooms": int(beds.group(1)) if beds else None,
            "bathrooms": int(baths.group(1)) if baths else None,
            "amenities": [],
        }

    async def moderate_listing(self, listing: dict[str, Any]) -> dict[str, Any]:
        """Simulado: solo marca para revisión un anuncio con la palabra clave de prueba."""
        text = " ".join(str(v) for v in listing.values() if v is not None).lower()
        if "[revisar-ia]" in text:
            return {
                "verdict": "review",
                "reasons": ["Anuncio marcado para revisión (simulado)"],
                "categories": ["other"],
            }
        return {"verdict": "ok", "reasons": [], "categories": []}

    async def generate_bot_prompt(self, text: str, tenant_name: str, max_chars: int) -> str:
        name = tenant_name or "la inmobiliaria"
        body = (
            f"Role\nEres el asistente virtual de {name}. Atiendes por WhatsApp con calidez.\n\n"
            f"Objective\nAgendar visitas a inmuebles de forma ágil.\n\n"
            f"Audience\n{text.strip()}\n\nStyle\nTono cercano y profesional; mensajes breves.\n"
        )
        return body[:max_chars]
