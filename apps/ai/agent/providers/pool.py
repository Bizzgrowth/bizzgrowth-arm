"""Clientes de proveedores reutilizados entre turnos y armado de la cadena.

Un cliente HTTP por (proveedor, URL base, huella de la clave): las conexiones se reutilizan entre
turnos y entre inmobiliarias con la misma clave, sin guardar la clave como llave del diccionario
(la huella es un SHA-256 recortado). La cadena (`FallbackLLM`) sí es una por turno.
"""

from __future__ import annotations

import hashlib
import threading
from collections import OrderedDict
from typing import Any

from agent.engine.loop import LLM, GeminiLLM
from agent.providers.anthropic import AnthropicLLM
from agent.providers.chain import FallbackLLM, Link
from agent.providers.openai_compat import OpenAICompatLLM

POOL_MAX = 32
_pool: OrderedDict[tuple[str, str, str], LLM] = OrderedDict()
_lock = threading.Lock()


def fingerprint(api_key: str) -> str:
    return hashlib.sha256(api_key.encode()).hexdigest()[:16]


def _new_client(provider: str, api_key: str, base_url: str | None) -> LLM:
    if provider == "gemini":
        return GeminiLLM(api_key)
    if provider == "anthropic":
        return AnthropicLLM(api_key, base_url=base_url)
    if provider in ("deepseek", "openai"):
        return OpenAICompatLLM(api_key, base_url=base_url, profile=provider)
    raise ValueError(f"proveedor desconocido: {provider!r}")


def client_for(provider: str, api_key: str, base_url: str | None = None) -> LLM:
    """Cliente reutilizable del proveedor (se crea la primera vez)."""
    key = (provider, (base_url or "").rstrip("/"), fingerprint(api_key))
    with _lock:
        client = _pool.get(key)
        if client is not None:
            _pool.move_to_end(key)
            return client
        client = _new_client(provider, api_key, base_url)
        _pool[key] = client
        while len(_pool) > POOL_MAX:
            _pool.popitem(last=False)  # el más antiguo; sus conexiones se cierran al recolectarlo
        return client


def clear_pool() -> None:
    """Solo pruebas."""
    with _lock:
        _pool.clear()


def chain_from_links(links: list[Any], **kwargs: Any) -> FallbackLLM:
    """Cadena desde el bloque `llm.chain` de la petición (`LLMLinkIn`, ya validado)."""
    return FallbackLLM(
        [
            Link(
                provider=lk.provider,
                model=lk.model,
                client=client_for(lk.provider, lk.api_key, lk.base_url),
                api_key=lk.api_key,
            )
            for lk in links
        ],
        **kwargs,
    )


def chain_from_env(entries: list[tuple[str, str, str]], **kwargs: Any) -> FallbackLLM | None:
    """Cadena desde `Settings.env_chain()` [(proveedor, modelo, clave)]; None si está vacía."""
    if not entries:
        return None
    return FallbackLLM(
        [Link(provider=p, model=m, client=client_for(p, k), api_key=k) for p, m, k in entries],
        **kwargs,
    )
