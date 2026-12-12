"""Modelo simulado por guion (modo `guion`) y grabadora de lo que el motor le pide al modelo."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from google.genai import types

from agent.engine import LLM
from evals.esquema import Paso


class GuionAgotado(Exception):
    """El motor pidió más respuestas al modelo de las que trae el guion del turno."""


def respuesta(paso: Paso, sustituir: Any = None) -> types.GenerateContentResponse:
    """Convierte un paso del guion en lo que devolvería Gemini (sin consumo de tokens)."""
    sub = sustituir or (lambda v: v)
    if paso.texto is not None:
        parts = [types.Part(text=sub(paso.texto))]
    else:
        parts = [
            types.Part(function_call=types.FunctionCall(name=c.nombre, args=sub(dict(c.args))))
            for c in paso.llamar
        ]
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=parts))],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=0, candidates_token_count=0
        ),
    )


class ModeloGuion:
    """Devuelve los pasos del guion en orden, sin mirar el prompt: determinista y sin red.

    Sirve para comprobar el motor y sus barreras (reintentos forzados, bloqueos de propiedades
    no disponibles, validación de horarios, redacción de datos internos, dedup…) con un modelo
    que se porta exactamente como dice el escenario, bien o mal."""

    def __init__(self, pasos: list[Paso], sustituir: Any = None) -> None:
        self.pasos = list(pasos)
        self.sustituir = sustituir
        self.usados = 0

    @property
    def sobrantes(self) -> int:
        return len(self.pasos) - self.usados

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> Any:
        if self.usados >= len(self.pasos):
            raise GuionAgotado(f"el motor pidió la respuesta {self.usados + 1} del modelo")
        paso = self.pasos[self.usados]
        self.usados += 1
        return respuesta(paso, self.sustituir)


@dataclass
class Grabadora:
    """Envuelve cualquier `LLM` y registra: llamadas, reintentos forzados (`mode=ANY`), los
    resultados de herramientas tal como los vio el modelo (ya redactados) y errores."""

    llm: LLM
    llamadas: int = 0
    forzadas: list[list[str]] = field(default_factory=list)
    resultados: list[tuple[str, dict[str, Any]]] = field(default_factory=list)
    errores: list[str] = field(default_factory=list)
    sistemas: list[str] = field(default_factory=list)

    @property
    def sistema(self) -> str:
        return self.sistemas[0] if self.sistemas else ""

    @property
    def reintentos(self) -> int:
        """Cada reintento del motor agrega instrucciones al prompt: un prompt nuevo = uno."""
        return max(0, len(self.sistemas) - 1)

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> Any:
        self.llamadas += 1
        sistema = config.system_instruction
        if isinstance(sistema, str) and sistema not in self.sistemas:
            self.sistemas.append(sistema)
        fcc = config.tool_config.function_calling_config if config.tool_config else None
        if fcc is not None and fcc.allowed_function_names is not None:
            self.forzadas.append(list(fcc.allowed_function_names))
        ultimo = contents[-1] if contents else None
        if ultimo is not None and ultimo.role == "user":
            for part in ultimo.parts or []:
                fr = part.function_response
                if fr is not None:
                    self.resultados.append((fr.name or "", dict(fr.response or {})))
        try:
            return await self.llm.generate(model=model, contents=contents, config=config)
        except Exception as exc:
            self.errores.append(f"{type(exc).__name__}: {exc}")
            raise


def como_texto(valor: Any) -> str:
    return json.dumps(valor, ensure_ascii=False, default=str)
