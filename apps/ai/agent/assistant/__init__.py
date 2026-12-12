"""Asistente configurable por nodos: resolución de la configuración y prompt por capas.

- `runtime.resolve` / `resolve_payload`: configuración efectiva del turno (`Assistant`).
- `compose.compose_system_prompt`: prompt de sistema (núcleo fijo → nodos → texto libre subordinado).
- `core`: garantías fijas; `sections/`: una función pura por nodo.
"""

from agent.assistant.compose import compose_system_prompt
from agent.assistant.context import PromptContext
from agent.assistant.runtime import ALWAYS_TOOLS, WRITE_TOOLS, Assistant, resolve, resolve_payload

__all__ = [
    "ALWAYS_TOOLS",
    "WRITE_TOOLS",
    "Assistant",
    "PromptContext",
    "compose_system_prompt",
    "resolve",
    "resolve_payload",
]
