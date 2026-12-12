"""Transcripción propia: el servicio `stt` del servidor (faster-whisper en CPU, gratis).

Es el primer eslabón de las notas de voz (`understanding.media_links`). Devuelve el texto con los
tramos dudosos ya marcados («[no se entiende]», «[¿palabra?]»); vacío si casi nada se entendió
(entonces la cadena sigue con el siguiente proveedor o la API responde con honestidad). Si está
ocupado (503 BUSY), sin modelo o caído, `understand` prueba el siguiente.

Autenticación: el mismo token interno con que la API llama a la IA (`X-Internal-Token`). Nunca
se registra el audio ni lo transcrito.
"""

from __future__ import annotations

import base64
from collections.abc import Sequence
from typing import TYPE_CHECKING

import httpx

if TYPE_CHECKING:
    from multimodal.understanding import MediaLink, Understood

OWN_PROVIDER = "propio"
# Nombre del eslabón antes de saber qué modelo cargó el servicio (lo informa en la respuesta).
OWN_MODEL = "whisper"
VOCABULARY_MAX_ITEMS = 40


def clean_vocabulary(vocabulary: Sequence[str]) -> list[str]:
    """Términos de los datos (ciudades, barrios): una línea, sin repetir y con tope."""
    seen: set[str] = set()
    out: list[str] = []
    for term in vocabulary:
        clean = " ".join(str(term).replace("[", " ").replace("]", " ").split())[:60]
        if clean and clean.lower() not in seen:
            seen.add(clean.lower())
            out.append(clean)
    return out[:VOCABULARY_MAX_ITEMS]


async def own_transcribe(link: MediaLink, data: bytes, mime: str, vocabulary: Sequence[str]):
    from multimodal.understanding import Understood

    async with httpx.AsyncClient(timeout=link.timeout) as client:
        res = await client.post(
            f"{(link.base_url or '').rstrip('/')}/transcribe",
            headers={"X-Internal-Token": link.api_key},
            json={
                "audio_base64": base64.b64encode(data).decode("ascii"),
                "mime_type": mime,
                "vocabulary": clean_vocabulary(vocabulary),
            },
        )
    res.raise_for_status()
    body = res.json()
    payload = body.get("data") if isinstance(body, dict) else None
    payload = payload if isinstance(payload, dict) else {}
    result: Understood = Understood(
        text=str(payload.get("text") or "").strip(),
        provider=OWN_PROVIDER,
        model=str(payload.get("model") or OWN_MODEL)[:100],
    )
    return result
