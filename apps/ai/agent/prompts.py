"""Prompt de sistema del agente (interfaz de siempre sobre el constructor por capas).

La plantilla única de antes se dividió en `agent/assistant/` (núcleo fijo + una sección por nodo).
`build_system_instruction` conserva su firma para el motor, las pruebas y las evaluaciones: sin
`assistant` usa los valores por defecto de cada nodo y el `bot_prompt` como instrucciones
adicionales (recortado al límite del contrato, con aviso en `warnings`).
"""

from __future__ import annotations

import datetime

from agent.assistant import Assistant, PromptContext, compose_system_prompt, resolve
from agent.assistant.context import CHANNEL_LABELS
from agent.assistant.core import channel_section
from agent.assistant.timefmt import DIAS as _DIAS
from agent.assistant.timefmt import MESES as _MESES
from agent.assistant.timefmt import format_now
from agent.assistant.timefmt import tz_info as _tz_info
from app.constants import EXTRA_INSTRUCTIONS_MAX_CHARS, RAG_MAX_CHARS

__all__ = [
    "CHANNEL_LABELS",
    "_DIAS",
    "_MESES",
    "_tz_info",
    "build_system_instruction",
    "channel_section",
    "format_now",
]


def build_system_instruction(
    *,
    contact_name: str | None,
    tenant_name: str = "",
    appointments: list[dict] | None,
    bot_prompt: str | None,
    rag_context: str | None,
    now: datetime.datetime,
    timezone: str = "America/Bogota",
    catalog_url: str | None = None,
    conversation_summary: str = "",
    bot_prompt_max: int = EXTRA_INSTRUCTIONS_MAX_CHARS,
    rag_max: int = RAG_MAX_CHARS,
    channel: str = "whatsapp",
    has_phone: bool = True,
    phone_asked: bool = False,
    assistant: Assistant | None = None,
    first_contact: bool = False,
    privacy_notice_sent: bool = False,
    extra_context: str = "",
) -> str:
    """Construye el system instruction SIN historial (el historial va como Contents)."""
    if assistant is None:
        assistant = resolve(
            tenant_name=tenant_name,
            timezone=timezone,
            bot_prompt=bot_prompt,
            catalog_url=catalog_url,
            extra_max_chars=bot_prompt_max,
        )
        assistant.rag_max_chars = rag_max
    ctx = PromptContext(
        assistant=assistant,
        now=now,
        contact_name=contact_name or None,
        appointments=list(appointments or []),
        rag_context=rag_context or "",
        memory_text=conversation_summary or "",
        channel=channel,
        has_phone=has_phone,
        phone_asked=phone_asked,
        first_contact=first_contact,
        privacy_notice_sent=privacy_notice_sent,
        extra_context=extra_context,
    )
    return compose_system_prompt(ctx)
