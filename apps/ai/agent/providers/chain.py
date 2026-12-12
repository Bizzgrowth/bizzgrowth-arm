"""Cadena de respaldo de proveedores: si uno no responde, contesta el siguiente.

`FallbackLLM` implementa el protocolo `LLM` del motor, así que el bucle de tools no cambia: cada
llamada (ronda) prueba los eslabones en orden y devuelve la primera respuesta buena. Lo ya hecho
en el turno (historial, herramientas ejecutadas) se conserva porque el bucle sigue siendo el mismo.

Reglas:

- El modelo lo decide cada eslabón: el `model` que llega del bucle se ignora.
- Pegajosa por turno: si un eslabón falla, las rondas siguientes del MISMO turno empiezan por el
  que respondió (una instancia por turno; los clientes HTTP sí se reutilizan, `pool.py`).
- Plazo repartido: la llamada trae su plazo total (`http_options.timeout`, lo que queda del turno).
  Un eslabón que no es el último usa como mucho `link_timeout` y deja al resto al menos
  `reserve` segundos (o la mitad de lo que queda, lo que sea mayor), así el respaldo nunca se queda
  sin tiempo. El último usa lo que queda (tope `link_timeout`).
- Errores: cualquier fallo pasa al siguiente. Los de disponibilidad (clave, límite, caído,
  plazo, conexión) se registran como aviso; `bad_request` como error con el detalle (es un bug o
  un modelo mal escrito). Si todos fallan: `GeminiUnavailable` (el motor da la contingencia).
- Las claves nunca salen: el detalle pasa por `scrub` y los eslabones no las muestran en `repr`.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import Any

from google.genai import types

from agent.engine.loop import LLM, GeminiUnavailable, token_counts
from agent.providers.errors import BAD_REQUEST, TIMEOUT, UNAVAILABLE, classify, scrub
from app.constants import (
    AGENT_CALL_TIMEOUT_SECONDS,
    AGENT_THINKING_LEVEL,
    AGENT_TURN_DEADLINE_SECONDS,
)

logger = logging.getLogger(__name__)

# Tiempo mínimo que se le guarda al respaldo cuando hay más de un eslabón.
FALLBACK_RESERVE_SECONDS = 15.0
# Margen para que el plazo propio venza antes que el del bucle (y no se confundan).
SAFETY_SECONDS = 0.2
# Por debajo de esto no vale la pena intentar un eslabón.
MIN_LINK_SECONDS = 0.5
# Firma comodín de Gemini 3 para llamadas a herramientas que hizo OTRO modelo (documentada por
# Google para historiales armados a mano).
GEMINI_SKIP_SIGNATURE = b"skip_thought_signature_validator"


@dataclass
class Link:
    provider: str
    model: str
    client: LLM = field(repr=False)
    api_key: str = field(default="", repr=False)  # solo para tachar el detalle de los errores


@dataclass
class Attempt:
    provider: str
    model: str
    ok: bool = False
    error: str | None = None
    rounds: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    tokens_thought: int = 0
    tokens_cached: int = 0

    def add(self, resp: Any) -> None:
        self.rounds += 1
        t_in, t_out, thought, cached = token_counts(resp)
        self.tokens_in += t_in
        self.tokens_out += t_out
        self.tokens_thought += thought
        self.tokens_cached += cached

    def as_dict(self) -> dict[str, Any]:
        return dict(self.__dict__)


def link_budget(
    remaining: float | None, *, last: bool, link_timeout: float | None, reserve: float
) -> float | None:
    """Segundos para un eslabón: sin comerse el tiempo del respaldo (ver docstring del módulo)."""
    if remaining is None:
        return link_timeout
    share = remaining if last else max(remaining - reserve, remaining / 2)
    return share if link_timeout is None else min(link_timeout, share)


def _for_gemini(link: Link, contents: list[types.Content]) -> list[types.Content]:
    """Historial apto para Gemini: sin razonamiento ajeno y con firma comodín en llamadas ajenas."""
    out: list[types.Content] = []
    for content in contents:
        if content.role != "model":
            out.append(content)
            continue
        parts = [
            p
            for p in content.parts or []
            if not (p.thought and not _gemini_signature(p.thought_signature))
        ]
        own = any(_gemini_signature(p.thought_signature) for p in parts)
        if not own and link.model.startswith("gemini-3"):
            parts = [
                p.model_copy(update={"thought_signature": GEMINI_SKIP_SIGNATURE})
                if p.function_call is not None
                else p
                for p in parts
            ]
        if parts:
            out.append(content.model_copy(update={"parts": parts}))
    return out


def _gemini_signature(sig: bytes | None) -> bool:
    return bool(sig) and not (sig or b"").startswith(b"anthropic")


def _link_config(
    link: Link, config: types.GenerateContentConfig, budget: float | None
) -> types.GenerateContentConfig:
    update: dict[str, Any] = {}
    if budget is not None:
        update["http_options"] = types.HttpOptions(timeout=max(1, int(budget * 1000)))
    if link.provider == "gemini":
        if not link.model.startswith("gemini-3"):
            update["thinking_config"] = None
        elif config.thinking_config is None and config.automatic_function_calling is not None:
            # Llamada del bucle del agente (el resumen de memoria va con lo predeterminado).
            update["thinking_config"] = types.ThinkingConfig(thinking_level=AGENT_THINKING_LEVEL)
    return config.model_copy(update=update)


class FallbackLLM:
    """Protocolo `LLM` sobre una cadena ordenada de eslabones (UNA instancia por turno)."""

    turn_deadline_seconds: float | None = AGENT_TURN_DEADLINE_SECONDS
    # El plazo por llamada lo maneja la cadena (por eslabón): el bucle le pasa lo que queda.
    call_timeout_seconds: float | None = None

    def __init__(
        self,
        links: list[Link],
        *,
        link_timeout_seconds: float | None = AGENT_CALL_TIMEOUT_SECONDS,
        reserve_seconds: float = FALLBACK_RESERVE_SECONDS,
        turn_deadline_seconds: float | None = AGENT_TURN_DEADLINE_SECONDS,
    ) -> None:
        if not links:
            raise ValueError("la cadena necesita al menos un proveedor")
        self.links = links
        self.link_timeout_seconds = link_timeout_seconds
        self.reserve_seconds = reserve_seconds
        self.turn_deadline_seconds = turn_deadline_seconds
        self._current = 0
        self._attempts: dict[int, Attempt] = {}
        self.answered: Link | None = None

    def __repr__(self) -> str:
        chain = ", ".join(f"{lk.provider}:{lk.model}" for lk in self.links)
        return f"FallbackLLM([{chain}])"

    # -------------------------------------------------------------- reporte del turno

    @property
    def provider(self) -> str:
        return self.answered.provider if self.answered else ""

    @property
    def model(self) -> str:
        return self.answered.model if self.answered else ""

    @property
    def primary_model(self) -> str:
        return self.links[0].model

    def attempts(self) -> list[dict[str, Any]]:
        return [self._attempts[i].as_dict() for i in sorted(self._attempts)]

    def _attempt(self, idx: int) -> Attempt:
        if idx not in self._attempts:
            link = self.links[idx]
            self._attempts[idx] = Attempt(provider=link.provider, model=link.model)
        return self._attempts[idx]

    # --------------------------------------------------------------------- llamada

    async def generate(
        self, *, model: str, contents: list[types.Content], config: types.GenerateContentConfig
    ) -> Any:
        del model  # lo decide cada eslabón
        total = None
        if config.http_options is not None and config.http_options.timeout:
            total = config.http_options.timeout / 1000
        started = time.monotonic()
        last_kind = ""
        for idx in range(self._current, len(self.links)):
            link = self.links[idx]
            remaining = None if total is None else total - (time.monotonic() - started)
            if remaining is not None:
                remaining -= SAFETY_SECONDS
                if remaining < MIN_LINK_SECONDS:
                    break
            budget = link_budget(
                remaining,
                last=idx == len(self.links) - 1,
                link_timeout=self.link_timeout_seconds,
                reserve=self.reserve_seconds,
            )
            attempt = self._attempt(idx)
            try:
                resp = await self._call(link, contents, config, budget)
            except Exception as exc:  # noqa: BLE001 — todo fallo pasa al siguiente eslabón
                last_kind = classify(exc)
                attempt.ok, attempt.error = False, last_kind
                self._log_failure(link, exc, last_kind, budget)
                continue
            attempt.ok, attempt.error = True, None
            attempt.add(resp)
            self._current = idx
            self.answered = link
            return resp
        self.answered = None
        raise GeminiUnavailable(f"ningún proveedor respondió (último: {last_kind or TIMEOUT})")

    async def _call(
        self,
        link: Link,
        contents: list[types.Content],
        config: types.GenerateContentConfig,
        budget: float | None,
    ) -> Any:
        cfg = _link_config(link, config, budget)
        history = _for_gemini(link, contents) if link.provider == "gemini" else contents
        call = link.client.generate(model=link.model, contents=history, config=cfg)
        try:
            return await (asyncio.wait_for(call, budget) if budget is not None else call)
        except Exception as exc:
            # Gemini: el modelo no acepta el nivel de razonamiento → una vez sin él.
            code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            rejected = code == 400 and "think" in str(exc).lower()
            if link.provider == "gemini" and rejected and cfg.thinking_config is not None:
                cfg = cfg.model_copy(update={"thinking_config": None})
                call = link.client.generate(model=link.model, contents=history, config=cfg)
                return await (asyncio.wait_for(call, budget) if budget is not None else call)
            raise

    def _log_failure(self, link: Link, exc: Exception, kind: str, budget: float | None) -> None:
        detail = scrub(str(exc) or type(exc).__name__, link.api_key)
        level = logging.WARNING if kind in UNAVAILABLE else logging.ERROR
        logger.log(
            level,
            "proveedor %s (%s) falló: %s%s — %s",
            link.provider,
            link.model,
            kind,
            f" plazo={budget:.1f}s" if budget is not None else "",
            detail,
        )
        if kind == BAD_REQUEST and not getattr(exc, "code", None):
            # Excepción inesperada (no HTTP): probablemente un bug de traducción; se deja la traza.
            logger.error("detalle del fallo de %s", link.provider, exc_info=exc)


def llm_report(llm: Any, fallback_model: str) -> tuple[str, str, list[dict[str, Any]]]:
    """(proveedor que respondió, modelo, intentos) de cualquier `LLM` (cadena o suelto)."""
    if isinstance(llm, FallbackLLM):
        return llm.provider, llm.model or llm.primary_model, llm.attempts()
    return str(getattr(llm, "provider", "") or ""), fallback_model, []
