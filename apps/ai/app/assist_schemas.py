"""Esquemas de las ayudas al EQUIPO: sin estado, sin base.

- `/inbox/suggest-reply`: BORRADOR de respuesta para el asesor de la Bandeja (nunca se envía solo).
- `/voice/summary`: resumen de 3 líneas y pendientes de una nota de voz larga ya transcrita.

La API arma el contexto con datos de UNA inmobiliaria; los textos de terceros (chat,
transcripción) son DATOS, nunca instrucciones.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field

from app.schemas import UUID_PATTERN, LLMConfigIn, Loose, UsageOut

Row = dict[str, Any]
Line = Annotated[str, Field(max_length=200)]


class AssistTenantIn(Loose):
    id: str = Field(pattern=UUID_PATTERN)
    name: str = Field(default="", max_length=120)
    timezone: str = "America/Bogota"


class SuggestMessageIn(Loose):
    # client = el cliente · assistant = el Empleado IA · advisor = una persona del equipo.
    role: Literal["client", "assistant", "advisor"]
    text: str = Field(default="", max_length=4000)
    at: str = ""


class SuggestReplyIn(Loose):
    tenant: AssistTenantIn
    now: str = ""
    advisor_name: str = Field(default="", max_length=120)
    channel: Literal["whatsapp", "instagram", "messenger"] = "whatsapp"
    lead: Row = Field(default_factory=dict)
    memory_summary: str | None = Field(default=None, max_length=6000)
    profile: Row = Field(default_factory=dict)
    properties: list[Row] = Field(default_factory=list, max_length=12)
    appointments: list[Row] = Field(default_factory=list, max_length=10)
    messages: list[SuggestMessageIn] = Field(default_factory=list, max_length=40)
    llm: LLMConfigIn | None = None


class SuggestReplyOut(BaseModel):
    text: str | None = None
    # Lo que el cliente preguntó y NO está en los datos (el asesor lo confirma antes de enviar).
    gaps: list[Line] = Field(default_factory=list, max_length=3)
    fallback: bool = False
    error: Literal["unavailable", "invalid"] | None = None
    usage: UsageOut = Field(default_factory=UsageOut)


class VoiceSummaryIn(Loose):
    tenant: AssistTenantIn
    speaker: Literal["team", "client"] = "team"
    transcript: str = Field(max_length=12000)
    seconds: int | None = Field(default=None, ge=0, le=3600)
    llm: LLMConfigIn | None = None


class VoiceSummaryOut(BaseModel):
    lines: list[Line] = Field(default_factory=list, max_length=3)
    todos: list[Line] = Field(default_factory=list, max_length=5)
    fallback: bool = False
    error: Literal["unavailable", "invalid"] | None = None
    usage: UsageOut = Field(default_factory=UsageOut)
