"""Datos de UN turno que necesita el constructor del prompt (sin dependencias de FastAPI)."""

from __future__ import annotations

import datetime
from dataclasses import dataclass, field
from typing import Any

from agent.assistant.runtime import Assistant
from agent.assistant.timefmt import format_now, localize

CHANNEL_LABELS = {
    "whatsapp": "WhatsApp",
    "instagram": "Instagram (mensajes directos)",
    "messenger": "Facebook Messenger",
}


@dataclass
class PromptContext:
    assistant: Assistant
    now: datetime.datetime
    # Solo el nombre que dio el cliente; None = no se sabe (nunca el del perfil de WhatsApp).
    contact_name: str | None = None
    appointments: list[dict[str, Any]] = field(default_factory=list)
    rag_context: str = ""
    memory_text: str = ""
    channel: str = "whatsapp"
    has_phone: bool = True
    # el asistente ya le pidió el número en lo que queda del historial (no insistir).
    phone_asked: bool = False
    first_contact: bool = False
    privacy_notice_sent: bool = False
    # Texto de contexto extra del motor (propiedades mostradas antes, no disponibles…).
    extra_context: str = ""

    @property
    def channel_label(self) -> str:
        return CHANNEL_LABELS.get(self.channel, "WhatsApp")

    @property
    def tenant(self) -> str:
        return self.assistant.tenant_name or "la inmobiliaria"

    @property
    def identity(self) -> str:
        """Cómo se presenta: «Sofía, el asistente virtual de X» o «el asistente virtual de X»."""
        base = f"el asistente virtual de {self.tenant}"
        name = self.assistant.assistant_name
        return f"{name}, {base}" if name else base

    @property
    def local_now(self) -> datetime.datetime:
        return localize(self.now, self.assistant.timezone)

    def time_info(self) -> tuple[str, str, str, str]:
        return format_now(self.now, self.assistant.timezone)
