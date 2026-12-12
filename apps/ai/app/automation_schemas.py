"""Contrato de `/automations/*`: espejo de `integrations/ai/automations.ts` (API)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas import LLMConfigIn, Loose, UsageOut


class FollowupTenantIn(Loose):
    name: str = Field(default="", max_length=200)
    timezone: str = "America/Bogota"


class FollowupLeadIn(Loose):
    # Solo si el cliente lo dio (la API filtra el del perfil de WhatsApp).
    name: str | None = Field(default=None, max_length=120)
    preferences: dict = Field(default_factory=dict)


class FollowupMessageIn(Loose):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)
    created_at: str = ""


class FollowupPropertyIn(Loose):
    id: str
    title: str = Field(max_length=300)
    operation: str = ""
    property_type: str = ""
    city: str | None = None
    zone: str | None = None
    price: float | None = None
    currency: str = "COP"
    bedrooms: int | None = None


class FollowupStyleIn(Loose):
    address_as: Literal["tu", "usted"] = "tu"
    emojis: Literal["none", "few", "normal"] = "few"


class FollowupIn(Loose):
    llm: LLMConfigIn | None = None
    tenant: FollowupTenantIn = Field(default_factory=FollowupTenantIn)
    lead: FollowupLeadIn = Field(default_factory=FollowupLeadIn)
    memory_summary: str | None = Field(default=None, max_length=60_000)
    messages: list[FollowupMessageIn] = Field(min_length=1, max_length=60)
    silent_days: int = Field(default=2, ge=1, le=60)
    new_properties: list[FollowupPropertyIn] = Field(default_factory=list, max_length=10)
    style: FollowupStyleIn = Field(default_factory=FollowupStyleIn)
    now: str = ""


class FollowupOut(BaseModel):
    send: bool
    text: str = ""
    reason: str = ""
    property_id: str | None = None
    usage: UsageOut


class SurveyReplyIn(Loose):
    llm: LLMConfigIn | None = None
    stage: Literal["rating", "comment"] = "rating"
    question: str = Field(default="", max_length=500)
    reply: str = Field(min_length=1, max_length=2000)


class SurveyReplyOut(BaseModel):
    is_answer: bool
    rating: int | None = None
    comment: str | None = None
    usage: UsageOut
