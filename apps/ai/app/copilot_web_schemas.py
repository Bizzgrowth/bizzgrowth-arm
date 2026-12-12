"""Esquemas de `/copilot/web-answer`: búsqueda en internet del copiloto del EQUIPO.

La API ya buscó (SearXNG propio), descargó y limpió las páginas con su protección anti-SSRF; aquí
solo llega TEXTO de terceros como DATO no confiable para redactar la respuesta con sus fuentes.
Nunca lo usa el Empleado IA de clientes.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from app.schemas import LLMConfigIn, Loose, UsageOut


class WebSourceIn(Loose):
    n: int = Field(ge=1, le=5)
    url: str = Field(max_length=2000)
    domain: str = Field(default="", max_length=200)
    title: str = Field(default="", max_length=300)
    snippet: str = Field(default="", max_length=1000)
    # Texto limpio de la página (la API ya lo recortó); vacío = solo el resumen del buscador.
    text: str = Field(default="", max_length=4000)


class WebAnswerIn(Loose):
    # Lo que pidió la persona (su mensaje) y la búsqueda que redactó la IA del copiloto.
    question: str = Field(max_length=1000)
    query: str = Field(default="", max_length=200)
    tenant_name: str = Field(default="", max_length=120)
    now: str = Field(default="", max_length=40)
    sources: list[WebSourceIn] = Field(min_length=1, max_length=5)
    llm: LLMConfigIn | None = None


class WebAnswerOut(BaseModel):
    text: str = ""
    # true = la IA no respondió (la API dice «no pude» y no inventa nada).
    fallback: bool = False
    usage: UsageOut = Field(default_factory=UsageOut)
